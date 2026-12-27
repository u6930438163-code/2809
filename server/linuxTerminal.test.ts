import assert from 'node:assert/strict';
import os from 'node:os';
import { test } from 'node:test';
import { parseDirectLinuxCommand, runLinuxDiagnostic, type LinuxCommand } from './linuxTerminal.ts';
import { makeMcpTrace } from './mcpClient.ts';
test('Linux command allowlist rejects shell syntax, extra arguments, and mutations',async()=>{
  assert.equal(parseDirectLinuxCommand('ifconfig -a'),'ifconfig');
  assert.equal(parseDirectLinuxCommand('wykonaj ifconfig'),'ifconfig');
  assert.equal(parseDirectLinuxCommand('ip -brief addr show'),'ip_addr');
  assert.equal(parseDirectLinuxCommand('whoami'),'whoami');
  for(const bad of ['ifconfig eth0 down','ifconfig; whoami','sudo ifconfig','ip link set lo down','$(whoami)','/bin/sh','whoami && id'])assert.equal(parseDirectLinuxCommand(bad),null);
  await assert.rejects(runLinuxDiagnostic('rm' as LinuxCommand),/Unknown/);
});
test('live non-root account and actual network diagnostic; no fabricated output', {skip: process.platform!=='linux'||os.userInfo().uid===0},async()=>{
  const previous=process.env.MCP_LINUX_USER; delete process.env.MCP_LINUX_USER;
  try{
    const who=await runLinuxDiagnostic('whoami');
    assert.equal(who.ok,true);assert.equal(who.uid,os.userInfo().uid);assert.equal(who.stdout.trim(),who.account);assert.equal(who.exitCode,0);
    const network=await runLinuxDiagnostic('ifconfig');
    assert.equal(network.account,who.account);assert.equal(network.uid,who.uid);
    assert.ok(network.command==='ifconfig -a'||network.command==='ip -brief addr show');
    if(network.ok){assert.equal(network.exitCode,0);assert.ok(network.stdout.trim());}
    else assert.ok(network.stderr);
    const trace=makeMcpTrace('linux_terminal_info',network,true,1);
    assert.equal(trace.ok,network.ok);assert.equal(trace.terminal?.command,network.command);
    process.env.MCP_LINUX_USER='root';
    const blocked=await runLinuxDiagnostic('whoami');assert.equal(blocked.ok,false);assert.equal(blocked.exitCode,null);
  }finally{if(previous===undefined)delete process.env.MCP_LINUX_USER;else process.env.MCP_LINUX_USER=previous;}
});
test('unverified or failed terminal result cannot appear as successful',()=>{
  assert.equal(makeMcpTrace('linux_terminal_info',{stdout:'fake'},true,1).ok,false);
  assert.equal(makeMcpTrace('other_tool',{ok:false},true,1).ok,false);
});
