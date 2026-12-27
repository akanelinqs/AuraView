export interface SampleAsset {
  id: string;
  name: string;
  src: string;
  originalFormat: string;
  recommendedFeature: string;
}

export const SAMPLE_ASSETS: SampleAsset[] = [
  {
    id: 'sample-camera',
    name: 'Leica_M3_Product.jpg',
    src: '/src/assets/images/sample_product_camera_1796280801694.jpg',
    originalFormat: 'JPEG',
    recommendedFeature: '适合测试：AI 智能抠图 / 尺寸与 DPI 转换',
  },
  {
    id: 'sample-kyoto-sign',
    name: 'Kyoto_Coffee_Menu.jpg',
    src: '/src/assets/images/sample_street_sign_japan_1796280803832.jpg',
    originalFormat: 'JPEG',
    recommendedFeature: '适合测试：AI 图片文字原位翻译',
  },
  {
    id: 'sample-alpine-lake',
    name: 'Alpine_Lake_Watermark.jpg',
    src: '/src/assets/images/sample_landscape_alpine_1796280803719.jpg',
    originalFormat: 'JPEG',
    recommendedFeature: '适合测试：AI 智能去水印 / 涂抹消除',
  },
  {
    id: 'sample-atrium',
    name: 'Minimal_Concrete_Atrium.jpg',
    src: '/src/assets/images/sample_architecture_atrium_1796280803456.jpg',
    originalFormat: 'JPEG',
    recommendedFeature: '适合测试：AI 提示词重绘 / 画质增强',
  },
];
