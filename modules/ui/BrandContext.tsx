"use client";

import Link from "next/link";
import { createContext, useContext } from "react";
import { defaultBrand, withBrandName, type Brand } from "./brandResolve";

/**
 * The brand for client components. The root layout reads it once on the
 * server (getBrand()) and provides it here; outside a provider (tests,
 * isolated previews) the built-in WonderID brand applies.
 */
const BrandContext = createContext<Brand>(defaultBrand);

export function BrandProvider({ brand, children }: { brand: Brand; children: React.ReactNode }) {
  return <BrandContext.Provider value={brand}>{children}</BrandContext.Provider>;
}

export function useBrand(): Brand {
  return useContext(BrandContext);
}

/** The configured product name, inline. Usable from server and client components. */
export function BrandName() {
  return <>{useBrand().name}</>;
}

/** Text written with the built-in name, shown with the configured one (see withBrandName). */
export function BrandText({ children }: { children: string }) {
  return <>{withBrandName(children, useBrand())}</>;
}

/** A link home that carries the configured name (`${name} home` with `home`), for a logo whose image is unlabelled. */
export function BrandHomeLink({ home = false, className, children }: { home?: boolean; className?: string; children: React.ReactNode }) {
  const { name } = useBrand();
  return (
    <Link href="/" aria-label={home ? `${name} home` : name} className={className}>
      {children}
    </Link>
  );
}
