import type { Metadata } from "next"
import { Geist, Geist_Mono } from "next/font/google"
import "./globals.css"

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
})

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
})

export const metadata: Metadata = {
  manifest: "/zion.webmanifest",
  icons: { apple: [{ url: "/branding/zion-official-apple-180.png", sizes: "180x180", type: "image/png" }] },
  appleWebApp: { capable: true, title: "ZION" },
  title: "Zion AI",
  description: "IA comercial para lojas de piscinas",
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="pt-BR">
      <body className={`${geistSans.variable} ${geistMono.variable} antialiased`}>
        {children}
      </body>
    </html>
  )
}