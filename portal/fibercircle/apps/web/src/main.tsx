import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app";
import { wallet, CoordinatorApi, browserPayments } from "./client";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App
      api={
        new CoordinatorApi(
          import.meta.env.VITE_COORDINATOR_URL ||
            (import.meta.env.DEV
              ? "http://localhost:8081"
              : "/fibercircle-api"),
        )
      }
      wallet={wallet}
      payments={browserPayments()}
    />
  </StrictMode>,
);
