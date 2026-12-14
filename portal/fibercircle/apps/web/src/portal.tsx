import { useEffect, useState } from "react";
import { App } from "./app";
import { browserPayments } from "./payment";
import { CoordinatorApi } from "./api";
import type { PortalAccount } from "./adapter";

const api = new CoordinatorApi(
  import.meta.env.VITE_COORDINATOR_URL || "/fibercircle-api",
);

export default function FiberCircle(props: {
  path: string;
  navigateTo: (path: string) => void;
  account: PortalAccount;
}) {
  const [payments] = useState(browserPayments);
  useEffect(() => () => payments.disconnect(), [payments]);
  return (
    <App
      api={api}
      wallet={props.account.wallet}
      payments={payments}
      portal={props}
    />
  );
}
