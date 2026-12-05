import { lazy, Suspense } from "react";
import { Toaster } from "sonner";
import { useTheme } from "./brand";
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
        <Suspense fallback={<div className="desk-loading" aria-busy="true" />}>
          <Desk page={route.page} routeSymbol={route.symbol} />
        </Suspense>
      )}
      <Toaster position="bottom-right" theme={theme} toastOptions={{ unstyled: true, classNames: { toast: "toast", title: "toast-title", description: "toast-desc", success: "toast-success", error: "toast-error", actionButton: "toast-action" } }} />
    </>
  );
}
