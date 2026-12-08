// What the webapp adds as Freeboard's side panel: listening to the chart.
import { connect } from "./bus.js";
import { targetFromSelection } from "./geo.js";

/** Hand every "Point camera here" chosen on the chart to `onTarget`. */
export async function watchChart(onTarget) {
  const chosen = (invocation) => {
    const target = targetFromSelection(invocation && invocation.target);
    if (target) onTarget(target);
  };
  const client = await connect();
  chosen(client.context.invocation);
  await client.on("action.invoked", chosen);
}
