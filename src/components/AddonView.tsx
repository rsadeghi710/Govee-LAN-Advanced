import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, Package } from 'lucide-react';
import { api } from '../lib/api';

interface AddonViewProps {
  notify: (msg: string, type?: 'success' | 'info' | 'error') => void;
}

const FILE_ORDER = ['hacs.json', 'manifest.json', 'services.yaml', 'govee_lan.py', 'README.md'];

export const AddonView: React.FC<AddonViewProps> = ({ notify }) => {
  const [files, setFiles] = useState<Record<string, string>>({});
  const [activeFile, setActiveFile] = useState<string>('hacs.json');
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let mounted = true;
    api
      .getAddonFiles()
      .then((res) => {
        if (mounted) {
          setFiles(res.files || {});
          const first = FILE_ORDER.find((f) => res.files?.[f]);
          if (first) setActiveFile(first);
        }
      })
      .catch(() => {
        notify('Could not load HACS package files', 'error');
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [notify]);

  const currentContent = files[activeFile] || '';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(currentContent);
      setCopied(true);
      notify(`Copied ${activeFile}`, 'info');
      setTimeout(() => setCopied(false), 1600);
    } catch {
      notify('Clipboard copy failed', 'error');
    }
  };

  const handleDownload = () => {
    const blob = new Blob([currentContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = activeFile;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* HACS Install Steps */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1C2331] p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <Package className="h-4 w-4 text-[#0284C7] dark:text-[#38BDF8]" />
          <h2 className="font-[var(--font-display)] text-base font-semibold text-slate-900 dark:text-slate-100">
            Install via HACS (Home Assistant Marketplace)
          </h2>
        </div>

        <ol className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <li className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#141923] p-4 space-y-1.5">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              1. Add Custom Repository
            </div>
            <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
              Push this project to GitHub, then open <strong>HACS → ⋮ → Custom repositories</strong>, paste your repo URL, and pick category <strong>Integration</strong>.
            </p>
          </li>
          <li className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#141923] p-4 space-y-1.5">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              2. Download & Restart HA
            </div>
            <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
              Search <strong>Govee Studio</strong> in HACS, click <strong>Download</strong>, then restart Home Assistant so <code className="font-mono">custom_components/govee_studio</code> loads.
            </p>
          </li>
          <li className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#141923] p-4 space-y-1.5">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              3. Add Integration & Open Studio
            </div>
            <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
              Go to <strong>Settings → Devices & Services → Add Integration → Govee Studio</strong>. The sidebar panel, entities, and local LAN UDP engine turn on automatically.
            </p>
          </li>
        </ol>
      </section>

      {/* File Inspector */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#1C2331] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-1">
            {FILE_ORDER.map((name) => (
              <button
                key={name}
                type="button"
                onClick={() => setActiveFile(name)}
                className={`rounded-md px-3 py-1.5 font-mono text-xs transition-colors whitespace-nowrap ${
                  activeFile === name
                    ? 'bg-[#03A9F4] text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {name}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopy()}
              disabled={!currentContent}
              className="flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? 'Copied' : 'Copy'}</span>
            </button>
            <button
              type="button"
              onClick={handleDownload}
              disabled={!currentContent}
              className="flex items-center gap-1.5 rounded-md bg-[#03A9F4] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0288D1] disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download</span>
            </button>
          </div>
        </div>

        {loading ? (
          <div className="p-8 text-xs text-slate-500 dark:text-slate-400">Loading HACS files...</div>
        ) : (
          <pre className="max-h-[460px] overflow-auto bg-slate-950 p-5 font-mono text-xs leading-relaxed text-slate-200">
            {currentContent || 'File unavailable.'}
          </pre>
        )}
      </section>
    </div>
  );
};
