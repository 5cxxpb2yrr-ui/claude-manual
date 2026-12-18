// Offline configuration generation only: no cloud calls and no deploy operation.
import {readFileSync,writeFileSync} from "node:fs";
import {pathToFileURL} from "node:url";
import {productionCandidate} from "../garage-production-release.mjs";

export function activationFiles(config,audit,drive){
 if(audit?.sourceRetained!==true||audit.destinationDeviceReviewRequired!==true||
    !Number.isSafeInteger(audit.originalFiles)||audit.originalFiles<0||
    audit.requiredDestinationObjects!==audit.originalFiles+1)
  throw Error("Verified migration audit required");
 if(typeof drive?.clientSecret!=="string"||drive.clientSecret.length<16||
    !/^[a-f0-9]{64}$/i.test(drive.encryptionKey||""))
  throw Error("Independent production Google Drive secrets required");
 const result=productionCandidate(config,audit);
 // Keep the baseline fingerprint and Drive credentials in encrypted Worker bindings,
 // never in the public repo, a CI artifact or Wrangler's plain-text vars output.
 const {GARAGE_BASELINE_SHA256,...vars}=result.vars;
 return {config:{...result,vars},secrets:{GARAGE_BASELINE_SHA256,GOOGLE_DRIVE_CLIENT_SECRET:drive.clientSecret,GOOGLE_DRIVE_ENCRYPTION_KEY:drive.encryptionKey}};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  const config=JSON.parse(readFileSync(new URL("../wrangler.jsonc",import.meta.url),"utf8").replace(/^\s*\/\/.*$/gm,""));
  const fixture=process.argv[2]==="--fixture";
  if(process.argv.length!==2&&!(fixture&&process.argv.length===3))throw Error("Unknown option");
  const audit=fixture?{status:"server-copy-verified",revision:19,receipts:19,requiredDestinationObjects:4,verifiedDestinationObjects:4,originalFiles:3,sourceRetained:true,destinationDeviceReviewRequired:true,baseline:"a".repeat(64)}:JSON.parse(process.env.MOTORNOTE_PRODUCTION_MIGRATION_AUDIT||"null");
  const result=activationFiles(config,audit,fixture?{clientSecret:"fixture-only-secret",encryptionKey:"b".repeat(64)}:{clientSecret:process.env.GOOGLE_DRIVE_CLIENT_SECRET,encryptionKey:process.env.GOOGLE_DRIVE_ENCRYPTION_KEY});
  writeFileSync(new URL("../.motornote-production.generated.json",import.meta.url),JSON.stringify(result.config,null,2)+"\n",{mode:0o600,flag:"wx"});
  writeFileSync(new URL("../.motornote-production.secrets.json",import.meta.url),JSON.stringify(result.secrets)+"\n",{mode:0o600,flag:"wx"});
  console.log("Activation configuration prepared (private files; no deployment).");
 }catch{console.error("Production activation configuration rejected. Check the verified migration audit and independent Drive secrets.");process.exitCode=1;}
}
