import { LogoMark } from '@/components/logo';
import { Waves } from '@/components/waves';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative isolate grid min-h-full place-items-center overflow-hidden bg-side px-4 py-10">
      <Waves className="pointer-events-none absolute inset-0 -z-20 size-full" />
      {/* Winieta: środek spokojniejszy, żeby formularz był czytelny na tle linii. */}
      <div
        aria-hidden
        className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_center,var(--side)_0%,color-mix(in_srgb,var(--side)_70%,transparent)_38%,transparent_75%)]"
      />
      <div className="w-full max-w-[400px]">
        <div className="mb-7 flex flex-col items-center gap-3 text-center">
          <LogoMark size={44} className="drop-shadow-[0_6px_16px_rgba(12,102,228,.35)]" />
          <div>
            <div className="text-lg font-semibold tracking-[-0.01em]">Agents Project</div>
            <div className="text-[13px] text-sub">Projekty i zadania dla ludzi i agentów AI</div>
          </div>
        </div>
        <div className="rounded-xl border border-line bg-bg/85 px-8 py-7 shadow-[0_24px_64px_-24px_rgba(9,30,66,.45),0_0_0_1px_rgba(9,30,66,.04)] backdrop-blur-md">
          {children}
        </div>
        <p className="mt-6 text-center text-xs text-sub">by Jakub Wawak</p>
      </div>
    </div>
  );
}
