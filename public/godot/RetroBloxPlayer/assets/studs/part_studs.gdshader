shader_type spatial;
render_mode diffuse_burley, specular_schlick_ggx;

// Authentic Classic Roblox Studded Plastic Shader with Multi-Surface & Full Studs Support
uniform vec4 albedo : source_color = vec4(0.56, 0.56, 0.58, 1.0);
uniform sampler2D stud_normal_tex : hint_normal, filter_linear_mipmap_anisotropic, repeat_enable;
uniform sampler2D stud_tex : source_color, filter_linear_mipmap_anisotropic, repeat_enable;
uniform float stud_density : hint_range(0.25, 4.0) = 1.0;
uniform float normal_depth : hint_range(0.0, 3.0) = 1.35;
uniform float roughness_val : hint_range(0.0, 1.0) = 0.38;
uniform float specular_val : hint_range(0.0, 1.0) = 0.52;

// Surface Stud Controls (Check stud_full for all faces, or toggle top, bottom, left, right, front, back)
uniform bool stud_full = false;
uniform bool stud_top = true;
uniform bool stud_bottom = false;
uniform bool stud_left = false;
uniform bool stud_right = false;
uniform bool stud_front = false;
uniform bool stud_back = false;

varying vec3 world_pos;
varying vec3 world_normal;

void vertex() {
	world_pos = (MODEL_MATRIX * vec4(VERTEX, 1.0)).xyz;
	world_normal = normalize(mat3(MODEL_MATRIX) * NORMAL);
}

void fragment() {
	vec3 base = albedo.rgb;
	float r_out = roughness_val;
	float s_out = specular_val;

	float dist_cam = length(world_pos - CAMERA_POSITION_WORLD);

	// Determine if current face should display studs
	bool has_studs = stud_full;
	vec2 uv_face = world_pos.xz;

	if (world_normal.y > 0.6) {
		// Top face
		if (stud_top || stud_full) {
			has_studs = true;
			uv_face = world_pos.xz;
		}
	} else if (world_normal.y < -0.6) {
		// Bottom face
		if (stud_bottom || stud_full) {
			has_studs = true;
			uv_face = world_pos.xz;
		} else {
			base *= 0.82;
			r_out = clamp(roughness_val + 0.12, 0.25, 0.95);
		}
	} else if (world_normal.x < -0.6) {
		// Left face
		if (stud_left || stud_full) {
			has_studs = true;
			uv_face = world_pos.zy;
		}
	} else if (world_normal.x > 0.6) {
		// Right face
		if (stud_right || stud_full) {
			has_studs = true;
			uv_face = world_pos.zy;
		}
	} else if (world_normal.z > 0.6) {
		// Front face
		if (stud_front || stud_full) {
			has_studs = true;
			uv_face = world_pos.xy;
		}
	} else if (world_normal.z < -0.6) {
		// Back face
		if (stud_back || stud_full) {
			has_studs = true;
			uv_face = world_pos.xy;
		}
	}

	if (has_studs) {
		if (dist_cam < 85.0) {
			vec2 uv_norm = uv_face * (stud_density * 0.25);
			vec4 n_tex_sample = texture(stud_normal_tex, uv_norm);
			if (length(n_tex_sample.rgb) > 0.05) {
				NORMAL_MAP = n_tex_sample.rgb;
				NORMAL_MAP_DEPTH = normal_depth;
			}
		}
	} else if (abs(world_normal.y) <= 0.6) {
		// Side faces subtle molded bevel
		float v_seam = smoothstep(0.48, 0.50, abs(fract(world_pos.y * stud_density) - 0.5));
		base *= 1.0 - v_seam * 0.05;
	}

	ALBEDO = base;
	ROUGHNESS = r_out;
	SPECULAR = s_out;
}
