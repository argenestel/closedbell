import { useEffect } from "react";
import { Logo, ThemeToggle } from "./brand";
import { linkProps } from "./route";

export function NotFound() {
  useEffect(() => {
    document.title = "Page not found | ClosedBell";
  }, []);
  return (
    <div className="min-h-screen">
      <header className="border-b">
        <div className="mx-auto flex h-16 max-w-[1200px] items-center px-5">
          <a className="flex items-center gap-2 text-[17px] font-bold no-underline" {...linkProps("/")}><Logo />ClosedBell</a>
          <span className="ml-auto"><ThemeToggle /></span>
        </div>
      </header>
      <main className="mx-auto max-w-[1200px] px-5 py-24">
        <h1 className="text-[44px] font-extrabold tracking-tight">Nothing here.</h1>
        <p className="mt-3 max-w-[48ch] text-lg text-muted-foreground">The desk trades mAAPL, mNVDA, mTSLA, mSPY, mQQQ, mMSFT, mGOOGL and mAMZN.</p>
        <div className="mt-8 flex gap-3">
          <a className="inline-flex h-12 items-center rounded-full bg-primary px-7 font-bold text-primary-foreground no-underline" {...linkProps("/trade")}>Open the app</a>
          <a className="inline-flex h-12 items-center rounded-full border px-7 font-bold no-underline hover:bg-accent" {...linkProps("/")}>Home</a>
        </div>
      </main>
    </div>
  );
}
