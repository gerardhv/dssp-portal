/// <reference types="astro/client" />

declare namespace App {
  interface Locals {
    /** Alleen gevuld onder /portaal, als er een geldige sessie is. */
    user?: import('./server/auth').SessionUser | null;
  }
}
