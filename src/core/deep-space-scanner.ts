export interface DeepSpaceTarget {
  sector: string;
  galacticCoords: {
    alpha: string;
    delta: string;
    parsecs: number;
  };
  anomalyDetected: boolean;
  anomalyName: string;
  encryptionShield: string;
}

export function selectRandomDeepSpaceSector(): DeepSpaceTarget {
  const randomParsecs = Math.floor(Math.random() * 8500000) + 1200000;
  const randomAlpha = (Math.random() * 360).toFixed(4);
  const randomDelta = (Math.random() * 180 - 90).toFixed(4);

  const anomalies = [
    'Dyson-Ring Sub-Sector 77G',
    'Pre-Singular Quantum Echo Anomaly',
    'Ancient Autonomous Relay Station (Dead-Signal)',
    'Dark Matter Resonance Void',
    'Baryonic Singularity Cluster Omega',
  ];

  const selectedAnomaly = anomalies[Math.floor(Math.random() * anomalies.length)];

  return {
    sector: `SECTOR-DEEP-${Math.floor(Math.random() * 9999)}`,
    galacticCoords: {
      alpha: `${randomAlpha}°`,
      delta: `${randomDelta}°`,
      parsecs: randomParsecs,
    },
    anomalyDetected: true,
    anomalyName: selectedAnomaly,
    encryptionShield: 'Dual-AEAD v3 Quantum-Resistant',
  };
}
