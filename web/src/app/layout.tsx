import type { Metadata } from "next";
import { Caveat, Inter } from "next/font/google";
import "./globals.css";
import { ClientWrapper } from "@/components/layout/ClientWrapper";
import { ThemeProvider } from "@/components/theme-provider";
import { ErrorBoundary } from "@/components/ErrorBoundary";

const inter = Inter({ subsets: ["latin"] });
// Teacher's-pen handwriting (same face as the checked-copy notes), used for the likely score.
const hand = Caveat({ subsets: ["latin"], weight: ["600", "700"], variable: "--font-pen" });

export const metadata: Metadata = {
  title: "Study Buddy AI",
  description: "Examiner-style feedback on your UPSC Mains answers",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className={`${inter.className} ${hand.variable}`}>
        <ErrorBoundary>
          <ThemeProvider
            attribute="class"
            defaultTheme="light"
            enableSystem={false}
          >
            <ClientWrapper>
              {children}
            </ClientWrapper>
          </ThemeProvider>
        </ErrorBoundary>
      </body>
    </html>
  );
}
