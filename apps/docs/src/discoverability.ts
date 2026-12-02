// What the docs tell crawlers and link previews: the one share image every page names, and the JSON-LD the home page
// carries. astro.config.mjs reads the image, src/components/Head.astro the JSON-LD, and test/discoverability.test.ts
// checks both against the built site.
import { githubLink } from "./chrome.js";

/**
 * The production address, the one definition: astro.config.mjs reads it for `site`. The share image and the JSON-LD
 * name it on every host, because a preview needs an absolute URL.
 */
export const SITE_ORIGIN = "https://docs.buildanagent.fyi";

/** The line on the share image, the start of the home page's tagline (test/discoverability.test.ts checks both). */
export const SHARE_TAGLINE = "Build an agent with six packages, from a model gateway to a command line.";

/** The address the share image prints in its footer. */
export const SHARE_FOOTER = "docs.buildanagent.fyi";

/**
 * The one share image. `path` is a file under public/; scripts/render-share-image.ts draws it. The alt text is made
 * from the same two constants as the picture, so the words on the image and the words that describe it cannot drift.
 */
export const SHARE_IMAGE = {
  path: "/share.png",
  type: "image/png",
  width: 1200,
  height: 630,
  alt: `Build An Agent docs. The prompt mark sits above the title “Build An Agent docs”, with the line “${SHARE_TAGLINE}” and the address ${SHARE_FOOTER} below it.`,
} as const;

/** The `<head>` entries that name the share image, in Starlight's `head` format. Every page gets them. */
export function shareImageHead() {
  const url = `${SITE_ORIGIN}${SHARE_IMAGE.path}`;
  const meta = (attrs: Record<string, string>) => ({ tag: "meta" as const, attrs });
  return [
    meta({ property: "og:image", content: url }),
    meta({ property: "og:image:type", content: SHARE_IMAGE.type }),
    meta({ property: "og:image:width", content: String(SHARE_IMAGE.width) }),
    meta({ property: "og:image:height", content: String(SHARE_IMAGE.height) }),
    meta({ property: "og:image:alt", content: SHARE_IMAGE.alt }),
    meta({ name: "twitter:image", content: url }),
    meta({ name: "twitter:image:alt", content: SHARE_IMAGE.alt }),
  ];
}

/** The home page's JSON-LD: a `@graph` of the docs site and the project's source repository. */
export interface HomeJsonLd {
  readonly "@context": "https://schema.org";
  readonly "@graph": readonly [
    {
      readonly "@type": "WebSite";
      readonly "@id": string;
      readonly name: string;
      readonly url: string;
      readonly description: string;
      readonly about: { readonly "@id": string };
    },
    {
      readonly "@type": "SoftwareSourceCode";
      readonly "@id": string;
      readonly name: string;
      readonly description: string;
      readonly codeRepository: string;
      readonly programmingLanguage: string;
      readonly url: string;
    },
  ];
}

/**
 * The home page's JSON-LD: the docs site, about the project, and the project's repository. `description` is the home
 * page's own description.
 */
export function homeJsonLd(description: string): HomeJsonLd {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": `${SITE_ORIGIN}/#website`,
        name: "Build An Agent docs",
        url: `${SITE_ORIGIN}/`,
        description,
        about: { "@id": `${githubLink.href}#project` },
      },
      {
        "@type": "SoftwareSourceCode",
        "@id": `${githubLink.href}#project`,
        name: "Build An Agent",
        description,
        codeRepository: githubLink.href,
        programmingLanguage: "TypeScript",
        url: githubLink.href,
      },
    ],
  };
}

/** JSON-LD as the text of a `<script type="application/ld+json">`. `<` is escaped, so the text can never end its element. */
export function jsonLdText(data: object): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
