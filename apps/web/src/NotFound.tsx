import { useEffect } from "react";
import { Logo, ThemeToggle } from "./brand";
import { linkProps } from "./route";

export function NotFound() {
  useEffect(() => {
    document.title = "Page not found | ClosedBell";
  }, []);
  return (
    <div className="flex min-h-screen flex-col">
      <header className="flex h-11 items-center border-b px-3">
        <a className="brand" {...linkProps("/")}><Logo /><span>ClosedBell</span></a>
        <span className="ml-auto"><ThemeToggle /></span>
      </header>
      <main className="flex-1 p-3">
        <section className="border bg-card p-6">
          <h1 className="text-[22px] font-semibold">Nothing at this address</h1>
          <p className="mt-2 text-muted-foreground">The desk trades mAAPL, mNVDA, mTSLA, mSPY, mQQQ, mMSFT, mGOOGL and mAMZN.</p>
          <p className="mt-5 flex gap-2">
            <a className="inline-flex h-9 items-center rounded-[4px] bg-primary px-4 font-semibold text-primary-foreground no-underline" {...linkProps("/trade")}>Open the desk</a>
            <a className="inline-flex h-9 items-center rounded-[4px] border px-4 no-underline hover:bg-accent" {...linkProps("/")}>Home</a>
          </p>
        </section>
      </main>
    </div>
  );
}
