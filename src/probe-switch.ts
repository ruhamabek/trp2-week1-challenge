import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
  let turnCount = 0;

  pi.on("before_provider_request", async (event, ctx) => {
    turnCount += 1;
    console.error(
      `[PROBE] before_provider_request #${turnCount} | activeModel=${ctx.model?.provider}/${ctx.model?.id}`
    );

    if (turnCount === 1) {
      const models = ctx.modelRegistry?.getAll?.() ?? [];
      const alt = models.find(
        (m: any) =>
          m.provider === "nvidia" &&
          m.id === "nvidia/nemotron-3.5-lightning-30b-a3b"
      );
      if (alt) {
        console.error(`[PROBE] calling pi.setModel -> ${alt.provider}/${alt.id}`);
        await pi.setModel(alt);
      }
    }
  });
}