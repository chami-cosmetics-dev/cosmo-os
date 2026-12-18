import { isVaultOsDeployment } from "@/lib/falcon-waybill-brand";

/** Store and report labels follow the deployment, never a client-supplied store ID. */
export function trustShopBrand() {
  return isVaultOsDeployment()
    ? { appName: "Vault OS", storeName: "Supplementvault.lk" }
    : { appName: "Cosmo OS", storeName: "Cosmetics.lk" };
}
