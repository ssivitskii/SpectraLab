import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App } from "./App";
import "./style.css";
import "./modules.css";
import "./effects.css";
// Static demo site only; a regular build drops this branch.
if (import.meta.env.VITE_DEMO) {
  const { installDemo } = await import("./demo");
  await installDemo(import.meta.env.VITE_DEMO);
}
const queryClient = new QueryClient({
  // The API usually runs on this computer, so a lost network must not pause requests.
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false, networkMode: "always" },
    mutations: { networkMode: "always" },
  },
});
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter basename={import.meta.env.BASE_URL}>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </React.StrictMode>,
);
