export type EcommerceKitGuidanceOptions = {
  hasActiveProductImages: boolean;
  hasActiveDetailPoster: boolean;
  hasActiveVideoStep: boolean;
  hasActiveSocialStep: boolean;
  singlePoster?: boolean;
  aspect?: string;
  boundRun?: boolean;
};

const PRODUCT_ART_DIRECTION = 'Within brief and brand, base all key visuals on one verified product difference.';

export function buildEcommerceKitGuidance(options: EcommerceKitGuidanceOptions): string {
  const hasMediaDeliverable = options.hasActiveProductImages || options.hasActiveDetailPoster || options.hasActiveVideoStep;
  const parts: string[] = [];
  if (options.hasActiveProductImages) {
    parts.push(
      PRODUCT_ART_DIRECTION,
      'With copy hidden, does the main action or form show its value beyond category cues?',
      'From page screenshots, extract only the real product—strip browser/card UI—into a clean ad.',
    );
  }
  if (hasMediaDeliverable) {
    parts.push(`Save standalone files in /workspace/projects/_outputs/assets/ (ASCII names, output_role="deliverable"). Auto-shown in chat and synced to Assets${options.boundRun ? ' & board' : ''}.`);
  }
  const aspectHint = options.aspect ? ` (${options.aspect})` : '';
  if (options.singlePoster && options.hasActiveProductImages) {
    parts.push(
      `Hero Visual fast-start (1 image): generate ONLY 1 publication-ready raster PNG/JPG hero visual poster${aspectHint} with legible fact-grounded copy, plus a concise headline and 3 selling-point bullets in the reply. Do NOT generate multi-image poster sets, storefront PDP banners, videos, landing pages, or ZIP bundles in this turn.`,
    );
  } else if (options.hasActiveProductImages) {
    if (options.hasActiveDetailPoster) {
      parts.push(
        `Posters/visuals: cohesive raster PNG/JPG set${aspectHint} (hero poster/main shot, selling-point callout poster, lifestyle visual, plus wide storefront PDP banner e.g. assets/pdp-banner.png) with legible fact-grounded copy.`,
      );
    } else if (options.hasActiveVideoStep && !options.hasActiveSocialStep) {
      parts.push(
        `Cover/anchor frame: 1 high-impact raster PNG/JPG key cover${aspectHint} anchored on the real product to pair with the promo video.`,
      );
    } else if (options.hasActiveSocialStep && !options.hasActiveVideoStep) {
      parts.push(
        `Social visual set: cohesive raster PNG/JPG carousel/poster set${aspectHint} with legible fact-grounded copy tailored for social feeds.`,
      );
    } else {
      parts.push(
        `Posters/visuals: cohesive raster PNG/JPG set${aspectHint} (hero poster/main shot, selling-point callout poster, lifestyle visual) with legible fact-grounded copy.`,
      );
    }
  } else if (options.hasActiveDetailPoster) {
    parts.push(
      `Storefront PDP banner: raster PNG/JPG hero banner & selling-point poster${aspectHint} (e.g. assets/pdp-banner.png) with legible fact-grounded copy.`,
    );
  }
  if (options.hasActiveVideoStep) {
    parts.push(
      `Promo video: standalone AIGC MP4 clip(s)${aspectHint} via multimodal video generation (image-to-video / text-to-video / native-audio) anchored on the real product photo or hero frame.`,
    );
  }
  parts.push('Interactive HTML (studio="design") or editable Motion (studio="motion") only on explicit request.');
  return `E-commerce AIGC kit: ${parts.join(' ')}`;
}

export function buildCompactEcommerceRule(options: Omit<EcommerceKitGuidanceOptions, 'boundRun'>): string | null {
  const aspectHint = options.aspect ? ` (${options.aspect})` : '';
  if (options.singlePoster && options.hasActiveProductImages) {
    return `${PRODUCT_ART_DIRECTION} Deliver ONLY 1 standalone raster PNG/JPG hero visual poster${aspectHint} in /workspace/projects/_outputs/assets/ (output_role="deliverable"); no extra images, videos, HTML, or Motion.`;
  }
  const deliverables: string[] = [];
  if (options.hasActiveProductImages && options.hasActiveDetailPoster) {
    deliverables.push('PNG/JPG posters + wide PDP banner');
  } else if (options.hasActiveProductImages) {
    deliverables.push(options.hasActiveVideoStep && !options.hasActiveSocialStep ? '1 PNG/JPG cover' : 'PNG/JPG posters');
  } else if (options.hasActiveDetailPoster) {
    deliverables.push('a raster PNG/JPG storefront PDP banner');
  }
  if (options.hasActiveVideoStep) {
    deliverables.push('AIGC MP4 promo');
  }
  if (!deliverables.length) return null;
  const direction = options.hasActiveProductImages ? `${PRODUCT_ART_DIRECTION} ` : '';
  return `${direction}Only ${deliverables.join(' + ')}${aspectHint} in /workspace/projects/_outputs/assets/ (output_role="deliverable"). HTML/Motion on explicit request.`;
}
