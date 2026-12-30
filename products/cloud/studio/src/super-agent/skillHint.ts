export function skillHint(id: string) {
  switch (id) {
    case 'frontend-design': return 'Describe the page, key features, layout and visual style. You can attach a screenshot.';
    case 'brandkit': return 'Describe the brand, audience and tone. You can attach a logo.';
    case 'card-xiaohongshu': return 'Describe the topic, audience and experience you want to share.';
    case 'ui-animation': return 'Describe the interface, trigger and motion you want.';
    case 'video-hyperframes': return 'Describe the scenes, duration and pacing. You can attach footage.';
    case 'ecommerce-image-workflow': return 'Upload a product photo and describe its key features and the shots you need.';
    default: return 'Describe your goal and any requirements. You can attach references.';
  }
}
