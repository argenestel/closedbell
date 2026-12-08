import { lazy, Suspense } from "react";
import { Toaster } from "sonner";
import { Loader, useTheme } from "./brand";
import { Landing } from "./Landing";
import { NotFound } from "./NotFound";
import { useRoute } from "./route";

// The desk (charts, ticket, motion, drawers) loads only when someone opens it; the landing page stays light.
const Desk = lazy(() => import("./Desk"));

export function App() {
  const route = useRoute();
  const { theme } = useTheme();
  return (
    <>
      {route.page === "landing" ? <Landing /> : route.page === "notfound" ? <NotFound /> : (
        <Suspense fallback={<div className="grid min-h-screen place-items-center" aria-busy="true"><Loader /></div>}>
          <Desk page={route.page} routeSymbol={route.symbol} />
        </Suspense>
      )}
      <Toaster
        position="bottom-right"
        theme={theme}
        toastOptions={{
          style: { fontFamily: "var(--font-sans)", fontSize: 13, borderRadius: 4, background: "var(--popover)", color: "var(--popover-foreground)", border: "1px solid var(--line-strong)", boxShadow: "none" },
          classNames: { success: "[&_[data-icon]]:text-up", error: "[&_[data-icon]]:text-down", description: "!text-muted-foreground", actionButton: "!rounded-[3px] !bg-primary !text-primary-foreground" },
        }}
      />
    </>
  );
}
