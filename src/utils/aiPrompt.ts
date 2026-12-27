/**
 * AI 编辑提示词构造（开发版 server.ts 与桌面版共用，保证两端提示词完全一致）。
 */

export type AiEditOperation = 'cutout' | 'recolor' | 'translate' | 'watermark' | 'redraw' | 'upscale';

export interface AiEditPayload {
  operation: AiEditOperation;
  imageBase64: string;
  mimeType: string;
  maskOverlayBase64?: string;
  prompt?: string;
  targetLang?: string;
  cutoutBg?: 'transparent' | 'white' | 'blue' | 'red' | 'gray';
  customBgHex?: string;
  qualityTier?: 'fast' | 'hd';
  resolution?: '1K' | '2K' | '4K';
  aspectRatio?: string;
}

export function buildInstruction(payload: AiEditPayload): string {
  const userPrompt = (payload.prompt ?? '').trim().slice(0, 1200);

  switch (payload.operation) {
    case 'cutout': {
      const bgMap: Record<string, string> = {
        transparent:
          'a 100% flat, uniform, solid pure vivid magenta background (#FF00FF, RGB 255,0,255) with ZERO shadows, ZERO gradients, ZERO floor reflections, and ZERO vignette so it can be chroma-keyed cleanly into transparency',
        white:
          'a clean pure studio white background (#FFFFFF) with subtle natural contact shading removed',
        blue:
          'a uniform standard ID-photo royal blue studio background (#2563EB)',
        red:
          'a uniform standard ID-photo crimson red studio background (#DC2626)',
        gray:
          'a clean neutral soft light-gray studio backdrop (#E5E7EB)',
      };
      const bgDesc = bgMap[payload.cutoutBg ?? 'transparent'] ?? bgMap.transparent;
      return [
        'Task: Precision foreground cutout / background removal.',
        `Accurately segment and isolate the primary foreground subject from the input image and place it onto ${bgDesc}.`,
        'Preserve every detail, texture, color, lighting, and fine edge (such as hair, fur, metal edges, or glass contours) of the foreground subject without altering or hallucinating its shape.',
        userPrompt ? `Additional user subject instruction: ${userPrompt}` : '',
        'Return only the edited image.',
      ]
        .filter(Boolean)
        .join(' ');
    }

    case 'recolor': {
      const hex =
        typeof payload.customBgHex === 'string' && /^#[0-9A-Fa-f]{6}$/.test(payload.customBgHex)
          ? payload.customBgHex.toUpperCase()
          : '#FFFFFF';
      return [
        'Task: Clean background replacement / solid color backdrop swap.',
        `Accurately segment the primary foreground subject (preserving fine hair, edges, clothing, and product details completely intact) and replace the entire background with a clean, uniform solid ${hex} studio background.`,
        'Eliminate harsh color fringe from the previous backdrop while keeping the foreground subject natural and unaltered.',
        userPrompt ? `Additional user instruction: ${userPrompt}` : '',
      ]
        .filter(Boolean)
        .join(' ');
    }

    case 'translate': {
      const targetLang = (payload.targetLang ?? '简体中文').trim().slice(0, 60);
      return [
        `Task: In-place visual image text translation into ${targetLang}.`,
        `Detect all readable text, signs, labels, menus, captions, and typography in the image and translate them accurately and naturally into ${targetLang}.`,
        'Re-render the translated text directly in-place inside the image, matching the original font style, weight, perspective, color, lighting, and surface texture seamlessly.',
        'Keep all non-text visual objects, people, background, and composition strictly unchanged.',
        userPrompt ? `Additional translation preference: ${userPrompt}` : '',
      ]
        .filter(Boolean)
        .join(' ');
    }

    case 'watermark': {
      if (payload.maskOverlayBase64) {
        return [
          'Task: Targeted watermark and unwanted object removal (inpainting).',
          'You are given two images: Image 1 is the original clean photograph. Image 2 shows translucent bright red brush strokes highlighting the exact regions to erase.',
          'Completely remove the watermarks, text, logos, or objects located underneath the red brush strokes in Image 2, and seamlessly reconstruct the natural underlying background texture, lighting, and geometry from Image 1.',
          'Do NOT leave any red brush tint behind. Leave every unmasked region of Image 1 completely untouched.',
          userPrompt ? `Additional user guidance: ${userPrompt}` : '',
        ]
          .filter(Boolean)
          .join(' ');
      }
      return [
        'Task: Automatic full-image watermark, signature, logo, and timestamp removal.',
        'Carefully locate and cleanly erase all watermarks, corner photographer signatures, copyright text, translucent tiled logos, date stamps, and overlaid text artifacts anywhere in the image.',
        'Reconstruct the covered pixels seamlessly so lighting, grain, water reflections, and textures match the surrounding photograph naturally.',
        'Preserve the rest of the photograph completely unchanged.',
        userPrompt ? `Additional user guidance: ${userPrompt}` : '',
      ]
        .filter(Boolean)
        .join(' ');
    }

    case 'upscale': {
      return [
        'Task: High-fidelity photo restoration, denoising, and super-resolution enhancement.',
        'Enhance clarity, recover crisp fine textures and sharp edges, reduce compression artifacts and sensor noise, and improve micro-contrast while keeping the exact composition, subject identity, and natural color fidelity intact.',
        'Do not invent new objects or alter faces/text.',
        userPrompt ? `Additional restoration preference: ${userPrompt}` : '',
      ]
        .filter(Boolean)
        .join(' ');
    }

    case 'redraw':
    default: {
      return [
        'Task: Creative AI image editing and prompt-guided redraw.',
        userPrompt || 'Enhance lighting and cinematic color grading while preserving the core composition.',
        'Maintain high visual coherence, crisp textures, and natural lighting consistency.',
      ].join(' ');
    }
  }
}
