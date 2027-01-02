/* ============================================================
   Omniverse Compute (OMC) — News feed data
   Add a post by appending one object below.
   - date : ISO date (display is localised via Intl)
   - kind : dev | airdrop | eco | gov   (drives the filter chips)
   - pin  : true → shown first with a badge
   - t/d  : i18n keys for the title and the excerpt
   - href : where "open" points (page or external URL)
   ============================================================ */

window.OMC_NEWS = [
  {
    id: "deep-2026-12-30-emissions",
    date: "2026-12-30",
    kind: "dev",
    t: "nw.deep5.t",
    d: "nw.deep5.d",
    href: "/news/revenue-gated-emissions",
    slug: "revenue-gated-emissions"
  },
  {
    id: "deep-2026-12-29-inference-training",
    date: "2026-12-29",
    kind: "dev",
    t: "nw.deep4.t",
    d: "nw.deep4.d",
    href: "/news/decentralized-gpu-inference-vs-training",
    slug: "decentralized-gpu-inference-vs-training"
  },
  {
    id: "deep-2026-12-28-contracts",
    date: "2026-12-28",
    kind: "dev",
    t: "nw.deep3.t",
    d: "nw.deep3.d",
    href: "/news/two-gpu-rental-markets",
    slug: "two-gpu-rental-markets"
  },
  {
    id: "deep-2026-12-28",
    date: "2026-12-28",
    kind: "dev",
    t: "nw.deep2.t",
    d: "nw.deep2.d",
    href: "/news/one-way-resource-loop",
    slug: "one-way-resource-loop"
  },
  {
    id: "deep-2026-12-27",
    date: "2026-12-27",
    kind: "dev",
    t: "nw.deep1.t",
    d: "nw.deep1.d",
    href: "/news/distributed-vs-decentralized-compute",
    slug: "distributed-vs-decentralized-compute"
  },
  {
    id: "allocation-2027",
    date: "2027-01-02",
    kind: "airdrop",
    pin: true,
    t: "nw.alloc.t",
    d: "nw.alloc.d",
    href: "/allocation"
  },
  {
    id: "airdrop-2026",
    date: "2026-10-27",
    kind: "airdrop",
    pin: true,
    t: "nw.announce.t",
    d: "nw.announce.d",
    href: "/news/omc-airdrop-is-open"
  },
  {
    id: "n1",
    date: "2026-10-01",
    kind: "dev",
    pin: true,
    t: "nw1.t",
    d: "nw1.d",
    href: "testnet.html"
  },
  {
    id: "n5",
    date: "2026-10-02",
    kind: "gov",
    t: "nw5.t",
    d: "nw5.d",
    href: "whitepaper.html#sec5"
  },
  {
    id: "n2",
    date: "2026-09-30",
    kind: "airdrop",
    t: "nw2.t",
    d: "nw2.d",
    href: "/allocation"
  },
  {
    id: "n3",
    date: "2026-09-29",
    kind: "dev",
    t: "nw3.t",
    d: "nw3.d",
    href: "whitepaper.html"
  },
  {
    id: "n4",
    date: "2026-09-28",
    kind: "eco",
    t: "nw4.t",
    d: "nw4.d",
    href: "https://github.com/CBTdao/omc-network",
    slug: "open-sourced-the-chain",
    external: true
  },
  {
    id: "n7",
    date: "2026-10-04",
    kind: "eco",
    t: "nw7.t",
    d: "nw7.d",
    href: "https://forum.omc.network/?utm_source=site&utm_medium=news",
    slug: "three-sites-ecosystem",
    external: true
  },
  {
    id: "n8",
    date: "2026-10-04",
    kind: "vo",
    t: "nw8.t",
    d: "nw8.d",
    href: "https://forum.omc.network/posts/the-power-wall-not-gpus?utm_source=site&utm_medium=news",
    slug: "jensen-ai-factories",
    external: true
  },
  {
    id: "n9",
    date: "2026-10-03",
    kind: "dev",
    t: "nw9.t",
    d: "nw9.d",
    href: "https://forum.omc.network/posts/gpu-cloud-pricing-is-a-scam?utm_source=site&utm_medium=news",
    slug: "gpu-cloud-pricing-watch",
    external: true
  },
  {
    id: "n10",
    date: "2026-10-03",
    kind: "vo",
    t: "nw10.t",
    d: "nw10.d",
    href: "https://forum.omc.network/posts/depin-2026-who-actually-has-users?utm_source=site&utm_medium=news",
    slug: "vitalik-dacc-decentralized-compute",
    external: true
  },
  {
    id: "n11",
    date: "2026-10-02",
    kind: "vo",
    t: "nw11.t",
    d: "nw11.d",
    href: "https://forum.omc.network/posts/real-cost-of-training-a-model-2026?utm_source=site&utm_medium=news",
    slug: "altman-cost-of-intelligence",
    external: true
  },
  {
    id: "n12",
    date: "2026-10-11",
    kind: "dev",
    pin: true,
    t: "nw12.t",
    d: "nw12.d",
    href: "/testnet"
  },
  {
    id: "n14",
    date: "2026-10-25",
    kind: "eco",
    t: "nw14.t",
    d: "nw14.d",
    href: "https://forum.omc.network/posts/water-footprint-power-plant-2026?utm_source=site&utm_medium=news",
    slug: "ai-water-bill-12x",
    external: true
  },
  {
    id: "n15",
    date: "2026-10-26",
    kind: "eco",
    t: "nw15.t",
    d: "nw15.d",
    href: "https://top.omc.network/glossary/quantization?utm_source=site&utm_medium=news",
    slug: "quantization-explained",
    external: true
  },
  {
    id: "n16",
    date: "2026-10-30",
    kind: "dev",
    t: "nw16.t",
    d: "nw16.d",
    href: "https://forum.omc.network/posts/network-fabric-third-bill-2026?utm_source=site&utm_medium=news",
    slug: "network-fabric-third-bill",
    external: true
  },
  {
    id: "n17",
    date: "2026-11-03",
    kind: "eco",
    t: "nw17.t",
    d: "nw17.d",
    href: "https://forum.omc.network/posts/workers-per-megawatt-labor-queue-2026?utm_source=site&utm_medium=news",
    slug: "gigawatt-electricians",
    external: true
  },
  {
    id: "n18",
    date: "2026-11-07",
    kind: "dev",
    t: "nw18.t",
    d: "nw18.d",
    href: "https://forum.omc.network/posts/800vdc-rack-power-arithmetic-2026?utm_source=site&utm_medium=news",
    slug: "800v-retires-54v-busbar",
    external: true
  },
  {
    id: "n19",
    date: "2026-11-11",
    kind: "eco",
    t: "nw19.t",
    d: "nw19.d",
    href: "https://forum.omc.network/posts/gb200-nvl72-rental-price-spread-2026?utm_source=site&utm_medium=news",
    external: true
  },
  {
    id: "n20",
    date: "2026-11-15",
    kind: "eco",
    t: "nw20.t",
    d: "nw20.d",
    href: "https://forum.omc.network/posts/ai-server-builder-margin-cash-2026?utm_source=site&utm_medium=news",
    external: true
  },
  {
    id: "n21",
    date: "2026-11-18",
    kind: "eco",
    t: "nw21.t",
    d: "nw21.d",
    href: "https://forum.omc.network/posts/hyperscaler-depreciation-useful-life-2026?utm_source=site&utm_medium=news",
    external: true
  },
  {
    id: "n22",
    date: "2026-11-21",
    kind: "eco",
    t: "nw22.t",
    d: "nw22.d",
    href: "https://forum.omc.network/posts/nvidia-q3-fy27-margin-bottom-memory-commitments-2026?utm_source=site&utm_medium=news",
    external: true
  },
  {
    id: "n23",
    date: "2026-11-21",
    kind: "dev",
    t: "nw23.t",
    d: "nw23.d",
    href: "/technology#post-quantum"
  },
  {
    id: "n24",
    date: "2026-11-21",
    kind: "eco",
    t: "nw24.t",
    d: "nw24.d",
    href: "/technology#agent-economy"
  },
  {
    id: "n25",
    date: "2026-11-24",
    kind: "eco",
    t: "nw25.t",
    d: "nw25.d",
    href: "https://forum.omc.network/posts/amd-server-cpu-share-record-q3-2026?utm_source=site&utm_medium=news",
    external: true
  },
  {
    id: "n26",
    date: "2026-11-27",
    kind: "eco",
    t: "nw26.t",
    d: "nw26.d",
    href: "https://forum.omc.network/posts/mailchimp-sale-bending-spoons-2026?utm_source=site&utm_medium=news",
    external: true
  },
  {
    id: "n27",
    date: "2026-12-04",
    kind: "dev",
    t: "nw27.t",
    d: "nw27.d",
    href: "/airdrop"
  },
  {
    id: "n28",
    date: "2026-12-18",
    kind: "dev",
    t: "nw28.t",
    d: "nw28.d",
    href: "/omb"
  },
  {
    id: "n29",
    date: "2026-12-19",
    kind: "dev",
    t: "nw29.t",
    d: "nw29.d",
    href: "/omb"
  },
  {
    id: "n30",
    date: "2026-12-20",
    kind: "dev",
    t: "nw30.t",
    d: "nw30.d",
    href: "/omb"
  },
  {
    id: "n31",
    date: "2026-12-21",
    kind: "dev",
    t: "nw31.t",
    d: "nw31.d",
    href: "/omb"
  }
];
