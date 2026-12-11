import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Providers } from "./providers";

export const metadata: Metadata = {
  title: { default: "CuidaiMed", template: "%s · CuidaiMed" },
  description: "Gestão para médicos e clínicas: agenda, prontuário, receita digital e financeiro.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#216b6e" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // suppressHydrationWarning: extensões do navegador (ex.: ColorZilla, gerenciadores de senha) injetam
    // atributos em <html>/<body> antes do React hidratar. Vale só para os atributos destes dois elementos.
    <html lang="pt-BR" suppressHydrationWarning>
      <body suppressHydrationWarning>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
