import type { Metadata } from "next";
import LibraryClient from "./library-client";
import "./library.css";

export const dynamic = "force-static";

export const metadata: Metadata = {
  title: "Library - Mikoroku",
  description: "Koleksi seri manga yang disimpan di Library Mikoroku.",
  alternates: {
    canonical: "https://mikoroku.com/library",
  },
};

export default function LibraryRoute() {
  return <LibraryClient />;
}
