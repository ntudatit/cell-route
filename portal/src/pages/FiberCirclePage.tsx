import { useCircleAccount } from "../hooks/useCircleAccount";
import { useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { AppLayout, PageHero } from "../components/layout/AppLayout";
import { useFeatureCcc } from "../dev-console/hooks";
import { clientNetwork } from "../utils/network";
import circleCss from "../../fibercircle/apps/web/src/styles.css?inline";
import embeddedCss from "./fiberCircle.css?inline";
import Circle from "@cellroute/fibercircle";

const scopedStyles = circleCss.replace(
  /@media\s*\(max-width:/g,
  "@container (max-width:",
);

export function FiberCirclePage() {
  const account = useCircleAccount();
  const { client } = useFeatureCcc();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [root, setRoot] = useState<ShadowRoot | null>(null);
  const path =
    pathname.slice("/fibercircle".length).replace(/\/$/, "") || "/circles";

  if (clientNetwork(client) !== "testnet") {
    return (
      <AppLayout>
        <PageHero
          title="FiberCircle"
          eyebrow="CKB Testnet"
          description="FiberCircle is available on CKB Testnet only."
        />
      </AppLayout>
    );
  }

  return (
    <AppLayout>
      <section
        aria-label="FiberCircle"
        ref={(element) => {
          if (element && !element.shadowRoot)
            setRoot(element.attachShadow({ mode: "open" }));
        }}
      >
        {!account && <p role="status">Reading portal wallet…</p>}
        {root &&
          account &&
          createPortal(
            <>
              <style>{scopedStyles}</style>
              <style>{embeddedCss}</style>
              <Circle
                key={account.address + ":" + account.lockHash}
                account={account}
                path={path}
                navigateTo={(next) => navigate("/fibercircle" + next)}
              />
            </>,
            root,
          )}
      </section>
    </AppLayout>
  );
}
