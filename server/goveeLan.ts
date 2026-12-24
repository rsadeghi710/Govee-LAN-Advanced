import dgram from 'dgram';
import { hexToRgb, type GoveeDevice, type LanConfig } from '../src/types/govee';

export interface DiscoveredDevice {
  ip: string;
  device: string;
  sku: string;
  bleVersionHard?: string;
  bleVersionSoft?: string;
  wifiVersionHard?: string;
  wifiVersionSoft?: string;
}

const IPV4_REGEX =
  /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;

export function isValidIPv4(ip: string): boolean {
  return IPV4_REGEX.test(ip.trim());
}

/**
 * Computes XOR checksum byte used by Govee 20-byte ptReal BLE/LAN frames.
 */
function xorChecksum(bytes: number[]): number {
  let cs = 0;
  for (const b of bytes) {
    cs ^= b & 0xff;
  }
  return cs & 0xff;
}

/**
 * Builds a Govee ptReal 20-byte segmented RGB frame encoded as base64.
 * Note: For H60A1 / multi-segment RGBIC devices, segment packets map colors
 * across bitmask groups or sequential index frames.
 */
export function encodePtRealSegmentPacket(
  segmentColors: string[],
  mainColor: string,
  includeMain = true
): string[] {
  const allColors = includeMain ? [...segmentColors, mainColor] : [...segmentColors];
  const groups = new Map<string, { r: number; g: number; b: number; indices: number[] }>();

  for (let i = 0; i < Math.min(allColors.length, 56); i++) {
    const { r, g, b } = hexToRgb(allColors[i]);
    const key = `${r},${g},${b}`;
    const existing = groups.get(key);
    if (existing) {
      existing.indices.push(i);
    } else {
      groups.set(key, { r, g, b, indices: [i] });
    }
  }

  const packets: string[] = [];
  for (const { r, g, b, indices } of groups.values()) {
    let mask = 0n;
    for (const idx of indices) {
      mask |= 1n << BigInt(idx);
    }
    const frame = new Array<number>(19).fill(0);
    frame[0] = 0x33;
    frame[1] = 0x05;
    frame[2] = 0x15; // RGBIC segment color mode
    frame[3] = 0x01; // Segment sub-command
    frame[4] = r;
    frame[5] = g;
    frame[6] = b;
    for (let byteIdx = 0; byteIdx < 7; byteIdx++) {
      frame[12 + byteIdx] = Number((mask >> BigInt(byteIdx * 8)) & 0xffn);
    }
    const checksum = xorChecksum(frame);
    packets.push(Buffer.from([...frame, checksum]).toString('base64'));
  }

  return packets;
}

const RAZER_ENABLE_PT = 'uwABsQEK'; // BB 00 01 B1 01 0A

/**
 * Builds a Govee Razer/DreamView 0xB0 streaming packet (length = 2 + count * 3).
 */
export function encodeRazerPacket(colors: string[], gradient = true): string {
  const count = Math.min(colors.length, 40);
  const length = 2 + count * 3;
  const payload: number[] = [
    0xbb,
    (length >> 8) & 0xff,
    length & 0xff,
    0xb0,
    gradient ? 0x01 : 0x00,
    count,
  ];
  for (let i = 0; i < count; i++) {
    const { r, g, b } = hexToRgb(colors[i]);
    payload.push(r, g, b);
  }
  const cs = xorChecksum(payload);
  payload.push(cs);
  return Buffer.from(payload).toString('base64');
}

export class GoveeLanEngine {
  private socket: dgram.Socket | null = null;
  private listening = false;
  private available = true;
  private lastError: string | null = null;
  private discovered = new Map<string, DiscoveredDevice>();
  private config: LanConfig;
  private onDeviceDiscovered?: (dev: DiscoveredDevice) => void;

  constructor(config: LanConfig, onDeviceDiscovered?: (dev: DiscoveredDevice) => void) {
    this.config = config;
    this.onDeviceDiscovered = onDeviceDiscovered;
  }

  public getStatus() {
    return {
      listening: this.listening,
      available: this.available,
      lastError: this.lastError,
      discoveredCount: this.discovered.size,
      ports: {
        discovery: this.config.discoveryPort,
        listen: this.config.listenPort,
        command: this.config.commandPort,
      },
    };
  }

  public updateConfig(next: LanConfig) {
    this.config = next;
  }

  public async start(): Promise<void> {
    if (this.socket) return;
    try {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });

      sock.on('error', (err) => {
        this.lastError = err.message;
        this.available = false;
        this.listening = false;
        try {
          sock.close();
        } catch {
          // ignore close errors
        }
        this.socket = null;
      });

      sock.on('message', (msg, rinfo) => {
        try {
          const parsed = JSON.parse(msg.toString('utf-8'));
          if (parsed?.msg?.cmd === 'scan' && parsed?.msg?.data) {
            const d = parsed.msg.data;
            const info: DiscoveredDevice = {
              ip: String(d.ip || rinfo.address),
              device: String(d.device || ''),
              sku: String(d.sku || 'Unknown'),
              bleVersionHard: d.bleVersionHard,
              bleVersionSoft: d.bleVersionSoft,
              wifiVersionHard: d.wifiVersionHard,
              wifiVersionSoft: d.wifiVersionSoft,
            };
            if (isValidIPv4(info.ip)) {
              this.discovered.set(info.ip, info);
              this.onDeviceDiscovered?.(info);
            }
          }
        } catch {
          // Non-JSON UDP packets safely ignored
        }
      });

      await new Promise<void>((resolve) => {
        sock.bind(this.config.listenPort, this.config.bindAddress, () => {
          try {
            sock.setBroadcast(true);
            sock.addMembership(this.config.multicastAddress);
            this.listening = true;
            this.available = true;
            this.lastError = null;
          } catch (err) {
            this.lastError =
              err instanceof Error ? err.message : 'Multicast unavailable in current runtime';
            this.listening = true;
            this.available = true;
          }
          resolve();
        });
      });

      this.socket = sock;
    } catch (err) {
      this.available = false;
      this.listening = false;
      this.lastError =
        err instanceof Error ? err.message : 'UDP socket unavailable — using simulator mode';
    }
  }

  public stop(): void {
    if (this.socket) {
      try {
        this.socket.close();
      } catch {
        // ignore
      }
      this.socket = null;
    }
    this.listening = false;
  }

  private sendRaw(ip: string, port: number, payload: Record<string, unknown>): Promise<boolean> {
    if (!this.socket || !isValidIPv4(ip)) {
      return Promise.resolve(false);
    }
    const targetPort = Number.isInteger(port) && port > 0 && port < 65536 ? port : 4003;
    const buffer = Buffer.from(JSON.stringify(payload), 'utf-8');
    return new Promise((resolve) => {
      this.socket?.send(buffer, 0, buffer.length, targetPort, ip, (err) => {
        resolve(!err);
      });
    });
  }

  public async scan(timeoutMs = 1500): Promise<{
    discovered: DiscoveredDevice[];
    udpAvailable: boolean;
    message: string;
  }> {
    this.discovered.clear();
    if (!this.socket) {
      await this.start();
    }
    if (!this.socket) {
      return {
        discovered: [],
        udpAvailable: false,
        message:
          'Local UDP multicast is unavailable in this environment. Devices remain editable in Simulator mode until deployed inside Home Assistant.',
      };
    }

    const scanMsg = {
      msg: {
        cmd: 'scan',
        data: { account_topic: 'reserve' },
      },
    };
    const sent = await this.sendRaw(
      this.config.multicastAddress,
      this.config.discoveryPort,
      scanMsg
    );

    if (!sent) {
      return {
        discovered: [],
        udpAvailable: false,
        message: 'Could not transmit multicast scan packet on this network interface.',
      };
    }

    await new Promise((r) => setTimeout(r, timeoutMs));
    return {
      discovered: Array.from(this.discovered.values()),
      udpAvailable: true,
      message:
        this.discovered.size > 0
          ? `Found ${this.discovered.size} Govee device(s) on local LAN.`
          : 'Scan completed. Ensure LAN Control is enabled inside the Govee Home app for each device.',
    };
  }

  public async applyPower(device: GoveeDevice, on: boolean): Promise<boolean> {
    if (!device.lanEnabled || device.simulated) return false;
    return this.sendRaw(device.ip, device.port, {
      msg: { cmd: 'turn', data: { value: on ? 1 : 0 } },
    });
  }

  public async applyBrightness(device: GoveeDevice, brightness: number): Promise<boolean> {
    if (!device.lanEnabled || device.simulated) return false;
    const clamped = Math.max(0, Math.min(100, Math.round(brightness)));
    return this.sendRaw(device.ip, device.port, {
      msg: { cmd: 'brightness', data: { value: clamped } },
    });
  }

  public async applyColorFrame(device: GoveeDevice): Promise<{
    sent: boolean;
    packetsSent: number;
    protocol: string;
  }> {
    if (!device.lanEnabled || device.simulated) {
      return { sent: false, packetsSent: 0, protocol: 'simulator' };
    }

    if (!device.power) {
      const ok = await this.applyPower(device, false);
      return { sent: ok, packetsSent: ok ? 1 : 0, protocol: 'turn' };
    }

    // Ensure power is on and apply master brightness scaled with main/ring
    const masterBright = Math.round(
      (device.brightness / 100) *
        (device.layoutType === 'ceiling_ring_main'
          ? Math.max(device.ringBrightness, device.mainBrightness)
          : device.ringBrightness)
    );

    if (device.protocolMode === 'standard' || device.layoutType === 'bulb') {
      const { r, g, b } = hexToRgb(
        device.layoutType === 'ceiling_ring_main' ? device.mainColor : device.segments[0] || device.mainColor
      );
      const ok1 = await this.applyPower(device, true);
      await new Promise((res) => setTimeout(res, 70));
      const ok2 = await this.applyBrightness(device, masterBright);
      await new Promise((res) => setTimeout(res, 70));
      const ok3 = await this.sendRaw(device.ip, device.port, {
        msg: { cmd: 'colorwc', data: { color: { r, g, b }, colorTemInKelvin: 0 } },
      });
      return {
        sent: ok1 || ok2 || ok3,
        packetsSent: [ok1, ok2, ok3].filter(Boolean).length,
        protocol: 'standard',
      };
    }

    if (device.protocolMode === 'razer') {
      const combined =
        device.layoutType === 'ceiling_ring_main'
          ? [...device.segments, device.mainColor]
          : device.segments;
      await this.sendRaw(device.ip, device.port, {
        msg: { cmd: 'razer', data: { pt: RAZER_ENABLE_PT } },
      });
      await new Promise((res) => setTimeout(res, 90));
      const packet = encodeRazerPacket(combined, true);
      const ok = await this.sendRaw(device.ip, device.port, {
        msg: { cmd: 'razer', data: { pt: packet } },
      });
      return { sent: ok, packetsSent: ok ? 2 : 0, protocol: 'razer' };
    }

    // Default: ptReal grouped segment packet dispatch with pacing
    const packets = encodePtRealSegmentPacket(
      device.segments,
      device.mainColor,
      device.layoutType === 'ceiling_ring_main'
    );
    let sentCount = 0;
    for (let i = 0; i < packets.length; i++) {
      if (i > 0) await new Promise((res) => setTimeout(res, 40));
      const ok = await this.sendRaw(device.ip, device.port, {
        msg: { cmd: 'ptReal', data: { command: [packets[i]] } },
      });
      if (ok) sentCount++;
    }
    return { sent: sentCount > 0, packetsSent: sentCount, protocol: 'ptReal' };
  }
}
