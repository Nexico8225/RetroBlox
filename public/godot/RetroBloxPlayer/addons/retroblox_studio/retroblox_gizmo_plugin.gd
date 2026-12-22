@tool
extends EditorNode3DGizmoPlugin
## Roblox Studio-style bright blue selection wireframe box + draggable 6-face single-sided Scale handles.
## Dragging any face handle stretches ONLY that face while keeping the opposite face anchored in place.

const HANDLE_NAMES := ["+X", "-X", "+Y", "-Y", "+Z", "-Z"]
const HANDLE_AXES := [
	Vector3(1, 0, 0),
	Vector3(-1, 0, 0),
	Vector3(0, 1, 0),
	Vector3(0, -1, 0),
	Vector3(0, 0, 1),
	Vector3(0, 0, -1),
]

var plugin_ref: EditorPlugin = null
var _line_mat: StandardMaterial3D
var _handle_mat: StandardMaterial3D


func _init() -> void:
	_line_mat = StandardMaterial3D.new()
	_line_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	_line_mat.albedo_color = Color(0.18, 0.62, 1.0, 1.0)
	_line_mat.no_depth_test = true
	add_material("rbx_box", _line_mat)

	_handle_mat = StandardMaterial3D.new()
	_handle_mat.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	_handle_mat.albedo_color = Color(0.25, 0.72, 1.0, 1.0)
	_handle_mat.no_depth_test = true
	add_material("rbx_handle", _handle_mat)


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


func _get_mesh_node(node: Node3D) -> MeshInstance3D:
	if node is MeshInstance3D:
		return node as MeshInstance3D
	return node.get_node_or_null("MeshInstance3D") as MeshInstance3D


func _get_handle_name(gizmo: EditorNode3DGizmo, handle_id: int, secondary: bool) -> String:
	if handle_id >= 0 and handle_id < HANDLE_NAMES.size():
		return "Scale Face " + HANDLE_NAMES[handle_id]
	return ""


func _get_handle_value(gizmo: EditorNode3DGizmo, handle_id: int, secondary: bool) -> Variant:
	var node := gizmo.get_node_3d()
	if node == null:
		return Vector3.ONE
	var mi := _get_mesh_node(node)
	if mi == null or mi.mesh == null:
		return Vector3.ONE
	if mi.mesh is BoxMesh:
		return [ (mi.mesh as BoxMesh).size, node.global_position ]
	if mi.mesh is PrismMesh:
		return [ (mi.mesh as PrismMesh).size, node.global_position ]
	return [ mi.mesh.get_aabb().size, node.global_position ]


func _set_handle(gizmo: EditorNode3DGizmo, handle_id: int, secondary: bool, camera: Camera3D, screen_pos: Vector2) -> void:
	var node := gizmo.get_node_3d()
	if node == null or handle_id < 0 or handle_id >= HANDLE_AXES.size():
		return
	var mi := _get_mesh_node(node)
	if mi == null or mi.mesh == null:
		return
	if not (mi.mesh is BoxMesh or mi.mesh is PrismMesh):
		return

	# Ensure mesh resource is unique before modifying size
	if not mi.mesh.resource_local_to_scene:
		mi.mesh = mi.mesh.duplicate()
		mi.mesh.resource_local_to_scene = true

	var axis_local: Vector3 = HANDLE_AXES[handle_id]
	var abs_axis := Vector3(absf(axis_local.x), absf(axis_local.y), absf(axis_local.z))

	var ray_from := camera.project_ray_origin(screen_pos)
	var ray_dir := camera.project_ray_normal(screen_pos)
	var world_axis := (node.global_transform.basis * axis_local).normalized()
	var origin := node.global_position

	# Closest point on the world axis line to the mouse ray
	var w0 := ray_from - origin
	var b := ray_dir.dot(world_axis)
	var d := ray_dir.dot(w0)
	var e := world_axis.dot(w0)
	var denom := 1.0 - b * b
	if absf(denom) < 0.0001:
		return
	var t_axis := (e - b * d) / denom
	var cur_size: Vector3 = (mi.mesh as BoxMesh).size if mi.mesh is BoxMesh else (mi.mesh as PrismMesh).size

	# Compute anchored opposite face in local space
	var current_half: float = cur_size.dot(abs_axis) * 0.5
	var desired_half: float = t_axis - 0.35
	var min_size := 0.25
	var new_half_raw := (desired_half + current_half) * 0.5
	var new_size_axis := maxf(desired_half + current_half, min_size)

	# Stud snapping if enabled on plugin
	var snap_on := true
	var snap_step := 0.5
	if plugin_ref != null:
		var se = plugin_ref.get("_snap_enabled")
		var ss = plugin_ref.get("_scale_snap_studs")
		if se != null:
			snap_on = bool(se)
		if ss != null:
			snap_step = maxf(0.05, float(ss))
	if snap_on:
		new_size_axis = maxf(snappedf(new_size_axis, snap_step), snap_step)

	var delta_size := new_size_axis - cur_size.dot(abs_axis)
	if absf(delta_size) < 0.0001:
		return

	var new_size := cur_size + abs_axis * delta_size
	if mi.mesh is BoxMesh:
		(mi.mesh as BoxMesh).size = new_size
	elif mi.mesh is PrismMesh:
		(mi.mesh as PrismMesh).size = new_size

	var cs := node.get_node_or_null("CollisionShape3D") as CollisionShape3D
	if cs != null and cs.shape is BoxShape3D:
		(cs.shape as BoxShape3D).size = new_size

	# Shift node center by half the delta along the dragged face axis so opposite face stays anchored!
	node.global_position += world_axis * (delta_size * 0.5)
	_redraw(gizmo)


func _commit_handle(gizmo: EditorNode3DGizmo, handle_id: int, secondary: bool, restore: Variant, cancel: bool = false) -> void:
	var node := gizmo.get_node_3d()
	if node == null or not (restore is Array) or restore.size() < 2:
		return
	var mi := _get_mesh_node(node)
	if mi == null or mi.mesh == null:
		return
	var old_size: Vector3 = restore[0]
	var old_pos: Vector3 = restore[1]
	var new_size: Vector3 = (mi.mesh as BoxMesh).size if mi.mesh is BoxMesh else ((mi.mesh as PrismMesh).size if mi.mesh is PrismMesh else old_size)
	var new_pos: Vector3 = node.global_position

	if cancel:
		if mi.mesh is BoxMesh:
			(mi.mesh as BoxMesh).size = old_size
		elif mi.mesh is PrismMesh:
			(mi.mesh as PrismMesh).size = old_size
		node.global_position = old_pos
		var cs := node.get_node_or_null("CollisionShape3D") as CollisionShape3D
		if cs != null and cs.shape is BoxShape3D:
			(cs.shape as BoxShape3D).size = old_size
		_redraw(gizmo)
		return

	if plugin_ref != null and plugin_ref.has_method("get_undo_redo"):
		var ur: EditorUndoRedoManager = plugin_ref.get_undo_redo()
		ur.create_action("Scale Part Face")
		if mi.mesh is BoxMesh or mi.mesh is PrismMesh:
			ur.add_do_property(mi.mesh, "size", new_size)
			ur.add_undo_property(mi.mesh, "size", old_size)
		ur.add_do_property(node, "global_position", new_pos)
		ur.add_undo_property(node, "global_position", old_pos)
		var cs := node.get_node_or_null("CollisionShape3D") as CollisionShape3D
		if cs != null and cs.shape is BoxShape3D:
			ur.add_do_property(cs.shape, "size", new_size)
			ur.add_undo_property(cs.shape, "size", old_size)
		ur.commit_action(false)


func _redraw(gizmo: EditorNode3DGizmo) -> void:
	gizmo.clear()
	var fs := EditorInterface.get_resource_filesystem()
	if fs != null and fs.is_scanning():
		return
	var node := gizmo.get_node_3d()
	if node == null:
		return
	var mi := _get_mesh_node(node)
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

	# Draggable 6-face handles (single-sided Roblox Studio Scale)
	var center := aabb.get_center()
	var hs := aabb.size * 0.5 + Vector3.ONE * 0.35
	var handles := PackedVector3Array([
		center + Vector3(hs.x, 0, 0),
		center + Vector3(-hs.x, 0, 0),
		center + Vector3(0, hs.y, 0),
		center + Vector3(0, -hs.y, 0),
		center + Vector3(0, 0, hs.z),
		center + Vector3(0, 0, -hs.z),
	])
	gizmo.add_handles(handles, get_material("rbx_handle", gizmo), PackedInt32Array([0, 1, 2, 3, 4, 5]))
