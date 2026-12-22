@tool
extends EditorNode3DGizmoPlugin
## Draws Roblox Studio-style bright blue selection wireframe boxes and 6-face RGB handles
## around selected 3D Parts / MeshInstance3D nodes.

var _line_mat: StandardMaterial3D
var _red_mat: StandardMaterial3D
var _green_mat: StandardMaterial3D
var _blue_mat: StandardMaterial3D


func _init() -> void:
	_line_mat = StandardMaterial3D.new()
	_line_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	_line_mat.albedo_color = Color(0.18, 0.62, 1.0, 1.0)
	_line_mat.no_depth_test = true
	add_material("rbx_box", _line_mat)

	_red_mat = StandardMaterial3D.new()
	_red_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	_red_mat.albedo_color = Color(1.0, 0.22, 0.22, 1.0)
	_red_mat.no_depth_test = true
	add_material("rbx_x", _red_mat)

	_green_mat = StandardMaterial3D.new()
	_green_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	_green_mat.albedo_color = Color(0.22, 0.92, 0.28, 1.0)
	_green_mat.no_depth_test = true
	add_material("rbx_y", _green_mat)

	_blue_mat = StandardMaterial3D.new()
	_blue_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	_blue_mat.albedo_color = Color(0.22, 0.56, 1.0, 1.0)
	_blue_mat.no_depth_test = true
	add_material("rbx_z", _blue_mat)


func _get_gizmo_name() -> String:
	return "RetroBloxSelectionBox"


func _has_gizmo(for_node_3d: Node3D) -> bool:
	if for_node_3d == null:
		return false
	if for_node_3d is MeshInstance3D:
		return true
	if for_node_3d is StaticBody3D or for_node_3d is RigidBody3D or for_node_3d is Area3D:
		return for_node_3d.get_node_or_null("MeshInstance3D") != null
	return false


func _redraw(gizmo: EditorNode3DGizmo) -> void:
	gizmo.clear()
	var node := gizmo.get_node_3d()
	if node == null:
		return
	var mi := node as MeshInstance3D if node is MeshInstance3D else (node.get_node_or_null("MeshInstance3D") as MeshInstance3D)
	if mi == null or mi.mesh == null:
		return

	var sel := EditorInterface.get_selection()
	if sel == null or not sel.get_selected_nodes().has(node):
		return

	var aabb := mi.mesh.get_aabb()
	var p := aabb.position - Vector3.ONE * 0.03
	var s := aabb.size + Vector3.ONE * 0.06
	var c0 := p
	var c1 := p + Vector3(s.x, 0, 0)
	var c2 := p + Vector3(s.x, 0, s.z)
	var c3 := p + Vector3(0, 0, s.z)
	var c4 := p + Vector3(0, s.y, 0)
	var c5 := p + Vector3(s.x, s.y, 0)
	var c6 := p + Vector3(s.x, s.y, s.z)
	var c7 := p + Vector3(0, s.y, s.z)

	var lines := PackedVector3Array([
		c0, c1, c1, c2, c2, c3, c3, c0,
		c4, c5, c5, c6, c6, c7, c7, c4,
		c0, c4, c1, c5, c2, c6, c3, c7,
	])
	gizmo.add_lines(lines, get_material("rbx_box", gizmo))

	# 6-face handles (RGB Roblox Studio Scale/Move visual indicators)
	var center := aabb.get_center()
	var hs := aabb.size * 0.5 + Vector3.ONE * 0.45
	var handles := PackedVector3Array([
		center + Vector3(hs.x, 0, 0),
		center + Vector3(-hs.x, 0, 0),
		center + Vector3(0, hs.y, 0),
		center + Vector3(0, -hs.y, 0),
		center + Vector3(0, 0, hs.z),
		center + Vector3(0, 0, -hs.z),
	])
	gizmo.add_handles(handles, get_material("rbx_box", gizmo), PackedInt32Array())
