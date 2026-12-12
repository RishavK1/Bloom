/** Official Node.js LTS binary; install only this reviewed file, never a remote installer. */
export const SANDBOX_NODE_VERSION = "22.24.0";
export const SANDBOX_RUNTIME_PATH = "/tmp/bloom-node-v22.24.0/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";
export const PREPARE_SANDBOX_RUNTIME = `
const fs=require("node:fs"),crypto=require("node:crypto"),cp=require("node:child_process");
const root="/tmp/bloom-node-v22.24.0",binary=root+"/bin/node";
const binaryHash="72e21d4997cdf1d1b4046a02d2d8556a5efae6d1d734d077674bc6b1e83a117e";
const hash=data=>crypto.createHash("sha256").update(data).digest("hex");
(async()=>{
  if(process.platform!=="linux"||process.arch!=="x64")throw Error("Unsupported sandbox platform");
  if(fs.existsSync(binary)&&hash(fs.readFileSync(binary))===binaryHash)return;
  for(const path of [root,root+"/bin"]){
    if(fs.existsSync(path)&&fs.lstatSync(path).isSymbolicLink())throw Error("Unsafe runtime path");
    fs.mkdirSync(path,{recursive:true,mode:0o700});
  }
  const response=await fetch("https://nodejs.org/dist/v22.24.0/node-v22.24.0-linux-x64.tar.gz",{redirect:"error",signal:AbortSignal.timeout(60000)});
  if(!response.ok||!response.body)throw Error("Runtime unavailable");
  const reader=response.body.getReader(),chunks=[];let size=0;
  try{for(;;){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>100*1024*1024)throw Error("Runtime too large");chunks.push(part.value);}}finally{await reader.cancel();}
  const data=Buffer.concat(chunks);
  if(hash(data)!=="041b90ba23e6cdf953295aa9eb437e4eba1e161eb492d52b63c1860ae428a463")throw Error("Runtime digest mismatch");
  const archive=root+"/node.tar.gz";fs.writeFileSync(archive,data,{mode:0o600,flag:"wx"});
  try{
    const result=cp.spawnSync("tar",["-xzf",archive,"--strip-components=2","-C",root+"/bin","node-v22.24.0-linux-x64/bin/node"],{stdio:"pipe"});
    if(result.status!==0||hash(fs.readFileSync(binary))!==binaryHash)throw Error("Runtime could not be prepared");
  }finally{fs.rmSync(archive,{force:true});}
})().catch(()=>{process.stderr.write("Reviewed Node runtime could not be prepared");process.exit(1)});
`;
