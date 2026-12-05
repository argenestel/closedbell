import { useEffect } from "react";
import { Logo } from "./brand";
import { linkProps } from "./route";

export function NotFound() {
  useEffect(() => {
    document.title = "Page not found | ClosedBell";
  }, []);
  return (
    <div className="landing">
      <header className="l-top">
        <a className="brand" {...linkProps("/")}><Logo /><span>ClosedBell</span></a>
        <a className="btn-primary l-cta" {...linkProps("/trade")}>Open the desk</a>
      </header>
      <main className="l-404">
        <h1>There's nothing at this address.</h1>
        <p>The desk trades eight stock tokens: mAAPL, mNVDA, mTSLA, mSPY, mQQQ, mMSFT, mGOOGL and mAMZN.</p>
        <p className="l-actions">
          <a className="btn-primary" {...linkProps("/trade")}>Go to the desk</a>
          <a className="btn-secondary" {...linkProps("/")}>Home</a>
        </p>
      </main>
    </div>
  );
}
