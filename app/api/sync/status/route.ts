import { route } from "@/lib/api";
import { getSyncOverview } from "@/lib/services/sheets-sync";

export const GET = route({ auth: ["super_admin", "admin"] }, async () => {
  const o = await getSyncOverview();
  // Never expose the lease owner token.
  const { lockOwner: _lockOwner, ...state } = o.state;
  void _lockOwner;
  return { ...o, state };
});
