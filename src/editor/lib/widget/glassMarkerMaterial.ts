import { Color, ShaderMaterial } from 'three'

/** Draw a centred circular lens on a camera-facing plane. */
export function glassMarkerMaterial(color: string | number): ShaderMaterial {
	return new ShaderMaterial({
		uniforms: { markerColor: { value: new Color(color) } },
		transparent: true,
		depthTest: false,
		depthWrite: false,
		toneMapped: false,
		vertexShader: `
			varying vec2 vLens;
			void main() {
				vLens = uv * 2.0 - 1.0;
				vec4 center = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
				vec2 size = vec2(length(modelViewMatrix[0].xyz), length(modelViewMatrix[1].xyz));
				center.xy += position.xy * size;
				gl_Position = projectionMatrix * center;
			}
		`,
		fragmentShader: `
			uniform vec3 markerColor;
			varying vec2 vLens;
			void main() {
				float radius = length(vLens);
				float edge = 1.0 - smoothstep(0.94, 1.0, radius);
				float rim = smoothstep(0.72, 0.97, radius);
				float glow = exp(-6.0 * dot(vLens - vec2(-0.24, 0.32), vLens - vec2(-0.24, 0.32)));
				vec3 tint = mix(markerColor * 0.68, markerColor * 1.16, 0.42 + 0.58 * glow);
				vec3 color = mix(tint, mix(markerColor, vec3(1.0), 0.60), rim * 0.65 + glow * 0.22);
				gl_FragColor = vec4(color, edge * (0.62 + rim * 0.28 + glow * 0.07));
				#include <colorspace_fragment>
			}
		`,
	})
}
