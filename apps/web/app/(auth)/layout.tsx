export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-full place-items-center bg-side px-4 py-10">
      <div className="w-full max-w-[400px]">
        <div className="mb-6 flex items-center justify-center gap-2 text-lg font-bold">
          <span className="grid size-7 place-items-center rounded-md bg-blue text-sm text-on-accent">A</span>
          Agents Project
        </div>
        <div className="rounded-md bg-bg px-8 py-7 shadow-[0_1px_1px_rgba(9,30,66,.25),0_0_1px_rgba(9,30,66,.31)]">
          {children}
        </div>
      </div>
    </div>
  );
}
