/** Fixed diagnostic commands, shared by local and remote MCP guard. */
const DIAGNOSTICS = new Set([
  'id','whoami','hostname','uptime','uname','uname -a','uname -r','free -h','df -h','nproc','lscpu','cat /etc/os-release',
  'ip addr','ip link','ip route','ifconfig','pwd','ls','ls -l','ls -la','git status --short','git rev-parse HEAD',
  'ps -eo pid,user,comm','systemctl --no-pager list-units --type=service',
]);
export function isFixedSvlDiagnostic(value:unknown):value is string {
  return typeof value==='string' && DIAGNOSTICS.has(value);
}
