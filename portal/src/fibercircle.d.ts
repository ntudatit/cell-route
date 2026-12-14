declare module "@cellroute/fibercircle" {
  import type { ComponentType } from "react";
  const FiberCircle: ComponentType<{
    path: string;
    navigateTo: (path: string) => void;
    account: import("../fibercircle/apps/web/src/adapter").PortalAccount;
  }>;
  export default FiberCircle;
}

declare module "@cellroute/circle-tx" {
  import type { ccc } from "@ckb-ccc/connector-react";
  export function prepareCircle(
    signer: ccc.Signer,
    circle: import("../fibercircle/apps/web/src/api").Circle,
    action: import("../fibercircle/apps/web/src/adapter").Action,
    deployment: { txHash: string; index: number; codeHash: string },
  ): Promise<{ id: string; tx: ccc.Transaction }>;
}
