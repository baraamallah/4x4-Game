import type { Metadata } from 'next';
import { Chakra_Petch, Plus_Jakarta_Sans, JetBrains_Mono } from 'next/font/google';
import './globals.css';

const chakraPetch = Chakra_Petch({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  variable: '--font-display',
});

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-sans',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['500', '700'],
  variable: '--font-mono',
});

export const metadata: Metadata = {
  title: 'Ridgeline 4x4 — Multiplayer Off-Road Driving Simulator',
  description:
    'Realistic 3D multiplayer off-road driving simulator built with Three.js, featuring 4WD suspension physics, four explorable biomes, trail challenges, hill climbs, and winch recovery missions.',
  openGraph: {
    title: 'Ridgeline 4x4 — Multiplayer Off-Road Driving Simulator',
    description:
      'Drive heavy-duty 4x4 trucks, lifted SUVs, and rock crawlers across mountains, muddy forests, desert dunes, and deep swamps with friends.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Ridgeline 4x4 — Multiplayer Off-Road Driving Simulator',
    description:
      'Realistic 3D multiplayer off-road driving simulator built with Three.js.',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${chakraPetch.variable} ${plusJakarta.variable} ${jetbrainsMono.variable}`}
    >
      <body
        suppressHydrationWarning
        className="overflow-hidden bg-[#111311] text-[#f2efe8] antialiased select-none font-sans"
        data-state="title"
      >
        {children}
      </body>
    </html>
  );
}
