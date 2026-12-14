/**
 * Automatic Sitemap Generator for Estúdio Triângulo
 * Generates SEO-optimized sitemap.xml for Google, Bing, and search engine crawling.
 */

import fs from "fs";
import path from "path";

const SITE_URL = "https://trianguloestudio.online";
const TODAY = new Date().toISOString().split("T")[0];

interface SitemapUrl {
  loc: string;
  lastmod: string;
  changefreq: "always" | "hourly" | "daily" | "weekly" | "monthly" | "yearly" | "never";
  priority: number;
  title?: string;
  images?: { loc: string; title: string }[];
}

const urls: SitemapUrl[] = [
  {
    loc: `${SITE_URL}/`,
    lastmod: TODAY,
    changefreq: "daily",
    priority: 1.0,
    title: "Triângulo Estúdio — Estúdio Mais Barato e Completo no Centro de São Paulo (90m² em Prédio Histórico)",
    images: [
      {
        loc: `${SITE_URL}/images/gallery/03-fundo-infinito.webp`,
        title: "Triângulo Estúdio - Fundo Infinito em U e Iluminação Godox no Centro de São Paulo"
      },
      {
        loc: `${SITE_URL}/images/gallery/11-quarto-vintage.webp`,
        title: "Triângulo Estúdio - Quarto Cênico Vintage em Prédio Histórico no Largo do Paissandu"
      },
      {
        loc: `${SITE_URL}/images/gallery/24-varanda-centro.webp`,
        title: "Triângulo Estúdio - Varanda com Vista para o Centro de São Paulo"
      },
      {
        loc: `${SITE_URL}/images/gallery/01-escritorio.webp`,
        title: "Triângulo Estúdio - Cenários, Escritório, Banheiro e Copa com Privacidade Total"
      }
    ]
  },
  {
    loc: `${SITE_URL}/estudio-para-clipes-centro-sp`,
    lastmod: TODAY,
    changefreq: "weekly",
    priority: 0.9,
    title: "Estúdio para Gravação de Clipes no Centro de São Paulo | Triângulo Estúdio"
  },
  {
    loc: `${SITE_URL}/estudio-fotografico-barato-centro-sp`,
    lastmod: TODAY,
    changefreq: "weekly",
    priority: 0.9,
    title: "Estúdio Fotográfico Barato e Completo no Centro de São Paulo | Triângulo Estúdio"
  },
  {
    loc: `${SITE_URL}/coworking-fotografico-sao-paulo`,
    lastmod: TODAY,
    changefreq: "weekly",
    priority: 0.8,
    title: "Coworking Fotográfico no Centro de São Paulo | Triângulo Estúdio"
  }
];

function generateSitemapXml(urlList: SitemapUrl[]): string {
  let xml = `<?xml version="1.0" encoding="UTF-8"?>\n`;
  xml += `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"\n`;
  xml += `        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"\n`;
  xml += `        xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"\n`;
  xml += `        xsi:schemaLocation="http://www.sitemaps.org/schemas/sitemap/0.9\n`;
  xml += `                            http://www.sitemaps.org/schemas/sitemap/0.9/sitemap.xsd\n`;
  xml += `                            http://www.google.com/schemas/sitemap-image/1.1\n`;
  xml += `                            http://www.google.com/schemas/sitemap-image/1.1/sitemap-image.xsd">\n`;

  urlList.forEach((item) => {
    xml += `  <url>\n`;
    xml += `    <loc>${item.loc}</loc>\n`;
    xml += `    <lastmod>${item.lastmod}</lastmod>\n`;
    xml += `    <changefreq>${item.changefreq}</changefreq>\n`;
    xml += `    <priority>${item.priority.toFixed(1)}</priority>\n`;

    if (item.images && item.images.length > 0) {
      item.images.forEach((img) => {
        xml += `    <image:image>\n`;
        xml += `      <image:loc>${img.loc}</image:loc>\n`;
        xml += `      <image:title>${escapeXml(img.title)}</image:title>\n`;
        xml += `    </image:image>\n`;
      });
    }

    xml += `  </url>\n`;
  });

  xml += `</urlset>\n`;
  return xml;
}

function escapeXml(unsafe: string): string {
  return unsafe
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function main() {
  const xmlContent = generateSitemapXml(urls);
  const publicDir = path.join(process.cwd(), "public");

  if (!fs.existsSync(publicDir)) {
    fs.mkdirSync(publicDir, { recursive: true });
  }

  const outputPath = path.join(publicDir, "sitemap.xml");
  fs.writeFileSync(outputPath, xmlContent, "utf8");
  console.log(`[SEO] Sitemap successfully generated at: ${outputPath}`);

  // Also keep AI-friendly robots.txt intact
  const robotsPath = path.join(publicDir, "robots.txt");
  const robotsContent = `# robots.txt for https://trianguloestudio.online/
User-agent: *
Allow: /

# Allow AI Search Engine Crawlers (ChatGPT Search, Perplexity, Gemini, Claude, Apple)
User-agent: GPTBot
Allow: /

User-agent: OAI-SearchBot
Allow: /

User-agent: ChatGPT-User
Allow: /

User-agent: PerplexityBot
Allow: /

User-agent: Google-Extended
Allow: /

User-agent: ClaudeBot
Allow: /

User-agent: Claude-Web
Allow: /

User-agent: Applebot-Extended
Allow: /

# Sitemap & LLMs discovery
Sitemap: https://trianguloestudio.online/sitemap.xml
# LLMs Text File for Generative AI Search Engines:
# https://trianguloestudio.online/llms.txt
`;
  fs.writeFileSync(robotsPath, robotsContent, "utf8");
  console.log(`[SEO] robots.txt successfully generated at: ${robotsPath}`);
}

main();
