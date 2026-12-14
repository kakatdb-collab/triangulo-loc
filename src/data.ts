/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { StudioSpace, Equipment, Testimonial } from "./types";

import studioHero from "./assets/images/studio_hero.webp";
import triangleConcept from "./assets/images/triangle_concept.webp";

// Expose paths to assets safely
export const ASSETS = {
  studioHero,
  triangleConcept,
  prismaStudioFirst: "/images/gallery/01-escritorio.webp",
};

export const STUDIO_SPACES: StudioSpace[] = [
  {
    id: "prisma",
    name: "Triângulo Estúdio",
    subtitle: "90m² em prédio histórico • Fundo infinito, quarto cênico e privacidade",
    description: "Estúdio completo de 90m² em prédio histórico no centro de São Paulo (Largo do Paissandu), com privacidade total para suas sessões de foto, gravação de clipes e produção de conteúdo. Equipado com ciclorama (fundo infinito) de madeira branco em 'U' (pé direito 3m, largura 3m, profundidade 3m e 3m de recuo) e trilhos aéreos de iluminação. Traz ainda escritório, quarto cênico rústico estilo Airbnb com visual antigo e industrial, mobília vintage, varanda com vista para o centro, banheiro e copa.",
    hourlyRate: 100,
    halfDayRate: 350,
    fullDayRate: 700,
    capacity: 15,
    area: "90m²",
    features: [
      "Trilhos aéreos pantográficos",
      "3 Tochas de estúdio Godox com modificadores",
      "Fundo infinito branco em U + Cortinas Blackout",
      "Quarto cênico, cenários vintage e varanda",
      "Banheiro privativo, copa e privacidade total nas sessões",
    ],
    imageUrl: ASSETS.prismaStudioFirst,
  }
];

export const EQUIPMENT_LIST: Equipment[] = [
  // Lighting
  {
    id: "aputure_600d",
    name: "Kit Aputure LS 600d Pro (LED Contínuo COB)",
    category: "lighting",
    price: 150,
    description: "Luz contínua de imensa intensidade para cinema e vídeo com controle wireless total e encaixe Bowens.",
    isAvailable: true,
  },
  // Camera & Glass
  {
    id: "sony_a7r5",
    name: "Câmera Sony Alpha A7R V + Lente 24-70mm f/2.8 GM II",
    category: "camera",
    price: 250,
    description: "Foco automático impulsionado por IA, sensor de 61 megapixels, extrema agilidade para editoriais e campanhas.",
    isAvailable: true,
  }
];

export const TESTIMONIALS: Testimonial[] = [
  {
    id: "t1",
    name: "Arthur Silveira",
    role: "Diretor Criativo @ Studio Sul",
    quote: "A estrutura do Triângulo Estúdio é simplesmente sensacional. Fazer editoriais no fundo infinito me poupou horas: os trilhos de teto facilitam muito o redirecionamento das tochas de flash e o espaço oferece total privacidade.",
    rating: 5,
    avatarUrl: "/images/gallery/01-escritorio.webp",
  },
  {
    id: "t2",
    name: "Vivian Martins",
    role: "Fotógrafa Autoral & Retratista",
    quote: "Eu me apaixonei pelo Triângulo Estúdio. A infraestrutura de iluminação e a amplitude do espaço criam uma atmosfera tão rica que torna o ensaio mais profissional e com resultado impecável.",
    rating: 5,
    avatarUrl: "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&q=80&w=150",
  },
  {
    id: "t3",
    name: "Julio Castro",
    role: "Produtor de Vídeo @ Nebula Core",
    quote: "Utilizamos o coworking do Triângulo para editar nossos materiais e o estúdio para produzir dois videoclipes inteiros comerciais. Privacidade, cenários versáteis e infraestrutura completa no centro de SP.",
    rating: 5,
    avatarUrl: "https://images.unsplash.com/photo-1500648767791-00dcc994a43e?auto=format&fit=crop&q=80&w=150",
  }
];
