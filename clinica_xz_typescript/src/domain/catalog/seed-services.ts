export interface SeedServiceDefinition {
  slug: string;
  name: string;
  durationMinutes: number;
  priceCents: number;
}

export const GLOBAL_SERVICES_SEED: readonly SeedServiceDefinition[] = [
  {
    slug: 'limpeza-de-pele-profunda',
    name: 'Limpeza de Pele Profunda',
    durationMinutes: 60,
    priceCents: 18000,
  },
  {
    slug: 'drenagem-linfatica-facial',
    name: 'Drenagem Linfática Facial',
    durationMinutes: 60,
    priceCents: 16000,
  },
  {
    slug: 'toxina-botulinica',
    name: 'Toxina Botulínica',
    durationMinutes: 30,
    priceCents: 85000,
  },
  {
    slug: 'peeling-quimico-suave',
    name: 'Peeling Químico Suave',
    durationMinutes: 30,
    priceCents: 22000,
  },
];

export const DEMO_SESSION_SEED_CLIENTS = {
  visitor: {
    name: 'Marina Costa (Visitante Demo)',
    phoneMasked: '(11) 9****-4102',
    isVisitor: true,
  },
  crmClients: [
    {
      name: 'Beatriz Almeida (Fictícia)',
      phoneMasked: '(11) 9****-2841',
      isVisitor: false,
    },
    {
      name: 'Camila Nogueira (Fictícia)',
      phoneMasked: '(11) 9****-7390',
      isVisitor: false,
    },
  ],
} as const;
