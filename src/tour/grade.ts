import { Effect } from 'postprocessing';
import { SRGBColorSpace, Uniform } from 'three';

/**
 * Final contrast and saturation. Works in display space with an S-curve that maps 0 to 0 and 1 to 1:
 * a linear contrast step pushes deep shadows below zero, and the sRGB conversion after it then yields
 * NaN, which some GPU drivers draw as white.
 */
export class GradeEffect extends Effect {
  constructor(contrast = 0.4, saturation = 0.16, lift = 0.008) {
    super('GradeEffect', /* glsl */ `
      uniform float contrast, saturation, lift;
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        vec3 c = clamp(inputColor.rgb, 0.0, 1.0);
        c = mix(c, c * c * (3.0 - 2.0 * c), contrast);
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c = mix(vec3(l), c, 1.0 + saturation);
        outputColor = vec4(clamp(c + lift * (1.0 - c), 0.0, 1.0), inputColor.a);
      }`, { uniforms: new Map<string, Uniform<number>>([['contrast', new Uniform(contrast)], ['saturation', new Uniform(saturation)], ['lift', new Uniform(lift)]]) });
    this.inputColorSpace = SRGBColorSpace;
  }
}
