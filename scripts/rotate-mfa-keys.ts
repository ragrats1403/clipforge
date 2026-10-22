import "dotenv/config";
import { createPrismaClient } from "@clip/database";
import { loadConfig } from "@clip/config";
import { rotateMfaKeys } from "../apps/api/src/mfa-key-rotation.js";
async function main(){const config=loadConfig(),execute=process.argv.includes("--execute");if(execute&&process.env.NODE_ENV!=="test"&&process.env.MFA_ROTATION_CONFIRM!==`ROTATE-MFA-KEYS:${config.MFA_KEY_VERSION}`)throw new Error("Exact MFA key-rotation operator confirmation is required");const decryptionKeys=new Map((config.MFA_DECRYPTION_KEYS??"").split(",").filter(Boolean).map(value=>value.split(":",2)as[string,string]));decryptionKeys.set(config.MFA_KEY_VERSION,config.MFA_ENCRYPTION_KEY);const db=createPrismaClient(config.DATABASE_URL);try{console.log(JSON.stringify(await rotateMfaKeys(db,{activeVersion:config.MFA_KEY_VERSION,activeKey:config.MFA_ENCRYPTION_KEY,decryptionKeys},{execute,limit:Number(process.env.MFA_ROTATION_BATCH_LIMIT||0)||undefined})))}finally{await db.$disconnect()}}
void main().catch(error=>{console.error(error instanceof Error?error.message:"MFA key rotation failed");process.exitCode=1});
