// Legacy entrypoint intentionally preserves local compatibility only. Public AI Studio gateway
// is not authorized by the native configuration; use a separately managed authenticated tunnel.
import { pathToFileURL } from 'node:url';
import { createMcpServer, startMcpBridge } from './mcp-bridge.mjs';
export function createAiStudioGateway(options){return createMcpServer(options);}
export function startAiStudioGateway({token=process.env.MCP_AUTH_TOKEN,port=Number(process.env.PORT||8080),appPort=Number(process.env.SVL_APP_PORT||3000)}={}){
  return startMcpBridge({token,port,appPort});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)startAiStudioGateway();
