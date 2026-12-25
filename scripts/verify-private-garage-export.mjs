// Run only on the computer holding the private export. No network or writes.
import {readFile,stat} from "node:fs/promises";
import {verifyPrivatePortableExport,PRIVATE_EXPORT_LIMIT} from "../garage-sync-forward-audit.mjs";
try{
 const [path,expected]=process.argv.slice(2);
 if(!path||process.argv.length>4)throw Error("Usage: node scripts/verify-private-garage-export.mjs <saved JSON file> [expected SHA-256]");
 const metadata=await stat(path);
 if(!metadata.isFile()||metadata.size<1||metadata.size>PRIVATE_EXPORT_LIMIT)throw Error("Private export size outside local review limit");
 const bytes=await readFile(path);
 if(bytes.length!==metadata.size)throw Error("File size changed during review");
 const result=await verifyPrivatePortableExport(bytes,expected??null);
 console.log(JSON.stringify({status:"private-export-verified",sha256:result.sha256,bytes:result.bytes,schemaVersion:result.report.schemaVersion,recordCounts:result.report.counts,attachments:result.report.attachments,sourceDocuments:result.state.sourceDocuments?.length||0,sourceRevisionMatch:"not checked by standalone verifier"}));
}catch{console.error("Private export verification failed; retain the original file. No data was uploaded or changed.");process.exitCode=1;}
