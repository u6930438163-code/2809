export interface ChatChannelConfig {
  channelId: string;
  target: 'chan_gpt_oss';
  name: string;
  shortLabel: string;
  participants: string[];
  encryption: string;
  status: string;
  roleSummary: string;
}

export function configureSyntheticChatChannels(): ChatChannelConfig[] {
  return [
    {
      channelId: 'chan_gpt_oss',
      target: 'chan_gpt_oss',
      name: 'Kanał Wyłączny: GPT-OSS 20B (vLLM ONLY)',
      shortLabel: 'GPT-OSS 20B',
      participants: ['Operator 2809', 'GPT-OSS 20B (openai/gpt-oss-20b)'],
      encryption: 'ECDH-P256 + HKDF-SHA256 + AES-256-GCM (VPN E2E)',
      status: 'LOCKED_STRICT_VLLM_ONLY',
      roleSummary: 'Jedyny aktywny kanał czatu i poleceń · wyłącznie GPT-OSS 20B przez vLLM + mostek Cloudflare GPU',
    },
  ];
}
