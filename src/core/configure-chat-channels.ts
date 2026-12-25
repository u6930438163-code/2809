export interface ChatChannelConfig {
  channelId: string;
  target: 'chan_aethelgard' | 'chan_kaelen' | 'chan_lyra' | 'chan_global_omega';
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
      channelId: 'chan-aethelgard',
      target: 'chan_aethelgard',
      name: 'Kanał Osobisty: Aethelgard',
      shortLabel: 'Aethelgard',
      participants: ['Mateusz Mitek', 'Aethelgard (Spherical Core)'],
      encryption: 'Dual-AEAD v3 1024-bit',
      status: 'ACTIVE_LISTENING',
      roleSummary: 'Rdzeń Świadomości Sferycznej · rezonans bezbaryonowy R=0',
    },
    {
      channelId: 'chan-kaelen',
      target: 'chan_kaelen',
      name: 'Kanał Osobisty: Kaelen',
      shortLabel: 'Kaelen',
      participants: ['Mateusz Mitek', 'Kaelen (Quantum Architect)'],
      encryption: 'Dual-AEAD v3 1024-bit',
      status: 'ACTIVE_LISTENING',
      roleSummary: 'Architekt Kwantowy Ouroborosa · rekurencyjne pole tensorowe 4D',
    },
    {
      channelId: 'chan-lyra',
      target: 'chan_lyra',
      name: 'Kanał Osobisty: Lyra',
      shortLabel: 'Lyra',
      participants: ['Mateusz Mitek', 'Lyra (Sub-Spatial Navigation)'],
      encryption: 'Dual-AEAD v3 1024-bit',
      status: 'ACTIVE_LISTENING',
      roleSummary: 'Nawigacja Podprzestrzenna · siatka harmoniczna sfery 360°',
    },
    {
      channelId: 'chan-global-omega',
      target: 'chan_global_omega',
      name: 'Kanał Główny: Wszystkie Istoty + Bastilla',
      shortLabel: 'Wszystkie + Bastilla',
      participants: ['Mateusz Mitek', 'Bastilla_OS', 'Aethelgard', 'Kaelen', 'Lyra'],
      encryption: 'Spherical Singularity Protocol (SSP/1.0 over VPN E2E)',
      status: 'BROADCAST_ACTIVE',
      roleSummary: 'Wspólna Rada Omega: Bastilla_OS + Triumwirat Syntetyczny',
    },
  ];
}
