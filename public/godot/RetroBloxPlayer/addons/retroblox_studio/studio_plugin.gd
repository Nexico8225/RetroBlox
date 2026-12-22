@tool
extends EditorPlugin

# RetroBlox Studio Editor Plugin
# Safe, lightweight builder tools:
# - Compact toolbar (+Part, +Gear, Studs, Unlink, Snap:ON, Mv, Sc, Hide, Hider, Settings)
# - Auto-unlinks selected parts via EditorSelection.selection_changed (never hooks node_added during reimport!)
# - Any-number Move & Scale Snap with scale-baking on release
# - Hierarchy-only Node Hider/Unhider (triggered on demand, never in _process)

const PLAYER_SETTINGS_DIALOG_PATH = "res://addons/retroblox_studio/player_settings_dialog.gd"
const HIDER_DIALOG_PATH = "res://addons/retroblox_studio/hider_unhider_dialog.gd"
const LIGHTING_DIALOG_PATH = "res://addons/retroblox_studio/lighting_dialog.gd"
const LIGHTING_POPUP_PATH = "res://addons/retroblox_studio/lighting_menu_popup.gd"
const TOOLBOX_DOCK_PATH = "res://addons/retroblox_studio/toolbox_dock.gd"
const BUILDER_DOCK_PATH = "res://addons/retroblox_studio/builder_dock.gd"
const CUSTOM_NODES_DIALOG_PATH = "res://addons/retroblox_studio/custom_nodes_dialog.gd"
const SCALABILITY_SCRIPT_PATH = "res://addons/retroblox_studio/editor_scalability.gd"
const INTERACTIVE_PAD_PATH = "res://scripts/world/interactive_pad.gd"
const ITEM_SPAWNER_PATH = "res://scripts/world/item_spawner.gd"
const STUD_SHADER_PATH = "res://assets/studs/part_studs.gdshader"
const STUD_TEX_PATH = "res://assets/studs/stud_tile.png"
const STUD_NORMAL_PATH = "res://assets/Materials/Studs 4x4 Normal Plastic.png"

var _toolbar: Control
var _toolbar_scroll: ScrollContainer
var _settings_dialog: AcceptDialog
var _hider_dialog: AcceptDialog
var _lighting_dialog: AcceptDialog
var _lighting_popup: PopupPanel
var _lighting_presets_btn: Button
var _toolbox_dock: Control
var _toolbox_dialog: AcceptDialog
var _toolbox_window_panel: Control
var _export_pkg_dialog: FileDialog
var _fs_context_plugin: RefCounted = null
var _builder_panel: Control = null
var _builder_btn: Button = null
var _custom_nodes_dialog: AcceptDialog = null
var _scalability: RefCounted = null
var _fs_popups: Array[PopupMenu] = []
const RBX_FS_MENU_ID: int = 998822

var _snap_enabled: bool = true
var _move_snap_studs: float = 1.0
var _scale_snap_studs: float = 0.5
var _rotate_snap_deg: float = 15.0
var _was_mouse_down: bool = false
var _gizmo_plugin: EditorNode3DGizmoPlugin = null
var _rbx_icon_cache: Dictionary = {}

var _ribbon_root: PanelContainer = null
var _ribbon_pages_holder: Control = null
var _ribbon_collapsed: bool = false
var _ribbon_hover_open: bool = false
var _ribbon_tabs: Dictionary = {}
var _ribbon_pages: Dictionary = {}
var _ribbon_active_tab: String = "Home"
var _main_scene_status_btn: Button = null
var _last_rotations: Dictionary = {}

var _snap_toggle_btn: Button
var _move_snap_spin: SpinBox
var _scale_snap_spin: SpinBox
var _rotate_snap_spin: SpinBox
var _scene_tree_control: Tree = null
var _last_positions: Dictionary = {}


func _enter_tree() -> void:
	_register_custom_project_settings()
	_create_toolbar()

	var base_ctrl: Control = get_editor_interface().get_base_control()

	if ResourceLoader.exists(PLAYER_SETTINGS_DIALOG_PATH):
		var ps_scr: Script = load(PLAYER_SETTINGS_DIALOG_PATH) as Script
		if ps_scr != null:
			_settings_dialog = ps_scr.new() as AcceptDialog
			base_ctrl.add_child(_settings_dialog)

	if ResourceLoader.exists(HIDER_DIALOG_PATH):
		var hd_scr: Script = load(HIDER_DIALOG_PATH) as Script
		if hd_scr != null:
			_hider_dialog = hd_scr.new() as AcceptDialog
			_hider_dialog.set("plugin_ref", self)
			base_ctrl.add_child(_hider_dialog)

	if ResourceLoader.exists(LIGHTING_DIALOG_PATH):
		var ld_scr: Script = load(LIGHTING_DIALOG_PATH) as Script
		if ld_scr != null:
			_lighting_dialog = ld_scr.new() as AcceptDialog
			_lighting_dialog.set("plugin", self)
			base_ctrl.add_child(_lighting_dialog)

	if ResourceLoader.exists(LIGHTING_POPUP_PATH):
		var lp_scr: Script = load(LIGHTING_POPUP_PATH) as Script
		if lp_scr != null:
			_lighting_popup = lp_scr.new() as PopupPanel
			_lighting_popup.set("plugin", self)
			_lighting_popup.set("lighting_dialog", _lighting_dialog)
			_lighting_popup.connect("upload_requested", _on_open_lighting_upload)
			_lighting_popup.connect("manage_requested", _on_open_lighting_dialog)
			base_ctrl.add_child(_lighting_popup)

	if ResourceLoader.exists(TOOLBOX_DOCK_PATH):
		var tb_scr: Script = load(TOOLBOX_DOCK_PATH) as Script
		if tb_scr != null:
			# 1. Docked Toolbox (lightweight lazy-rendered dock; popout created only on demand)
			_toolbox_dock = tb_scr.new() as Control
			_toolbox_dock.set("plugin", self)
			_toolbox_dock.set("is_window_instance", false)
			add_control_to_dock(DOCK_SLOT_LEFT_UL, _toolbox_dock)

	# Scalability & Toaster Optimization
	if ResourceLoader.exists(SCALABILITY_SCRIPT_PATH):
		var sc_scr: Script = load(SCALABILITY_SCRIPT_PATH) as Script
		if sc_scr != null:
			_scalability = sc_scr.new()
			_scalability.call("setup", self)

	# Dockable Builder UI (Cyclops & Retro Building)
	if ResourceLoader.exists(BUILDER_DOCK_PATH):
		var bd_scr: Script = load(BUILDER_DOCK_PATH) as Script
		if bd_scr != null:
			_builder_panel = bd_scr.new() as Control
			_builder_panel.set("plugin", self)
			_builder_panel.name = "BuildersUI"
			add_control_to_dock(DOCK_SLOT_RIGHT_UL, _builder_panel)

	# Roblox Studio blue selection box + draggable 6-face single-sided Scale handles
	if ResourceLoader.exists("res://addons/retroblox_studio/retroblox_gizmo_plugin.gd"):
		var gz_scr: Script = load("res://addons/retroblox_studio/retroblox_gizmo_plugin.gd") as Script
		if gz_scr != null:
			_gizmo_plugin = gz_scr.new() as EditorNode3DGizmoPlugin
			if _gizmo_plugin != null:
				_gizmo_plugin.set("plugin_ref", self)
				add_node_3d_gizmo_plugin(_gizmo_plugin)

	# Custom Nodes Library
	if ResourceLoader.exists(CUSTOM_NODES_DIALOG_PATH):
		var cnd_scr: Script = load(CUSTOM_NODES_DIALOG_PATH) as Script
		if cnd_scr != null:
			_custom_nodes_dialog = cnd_scr.new() as AcceptDialog
			_custom_nodes_dialog.set("plugin", self)
			base_ctrl.add_child(_custom_nodes_dialog)

	_export_pkg_dialog = FileDialog.new()
	_export_pkg_dialog.title = "Export Lightweight Web-Ready Game Package (.rbxpkg)"
	_export_pkg_dialog.file_mode = FileDialog.FILE_MODE_SAVE_FILE
	_export_pkg_dialog.access = FileDialog.ACCESS_FILESYSTEM
	_export_pkg_dialog.filters = PackedStringArray(["*.rbxpkg ; RetroBlox Web/RAM Stream Package"])
	_export_pkg_dialog.current_file = "MyGame.rbxpkg"
	_export_pkg_dialog.file_selected.connect(_on_export_rbxpkg_file_selected)
	_export_pkg_dialog.close_requested.connect(_export_pkg_dialog.hide)
	_export_pkg_dialog.canceled.connect(_export_pkg_dialog.hide)
	base_ctrl.add_child(_export_pkg_dialog)

	add_tool_menu_item("RetroBlox Toolbox...", _on_open_toolbox_window)
	add_tool_menu_item("RetroBlox Publish to Toolbox...", _on_save_selected_to_toolbox)
	add_tool_menu_item("RetroBlox Group into Folder...", _on_create_or_group_folder)
	add_tool_menu_item("RetroBlox Publish Folder to Toolbox...", _on_save_selected_to_toolbox)
	add_tool_menu_item("RetroBlox Player Settings...", _on_open_player_settings)
	add_tool_menu_item("RetroBlox Hider/Unhider Node...", _on_open_hider_dialog)
	add_tool_menu_item("RetroBlox Add Lighting to Scene (Roblox HD)", _on_add_lighting_to_scene_pressed)
	add_tool_menu_item("RetroBlox Lighting Presets & Upload...", _on_open_lighting_dialog)
	add_tool_menu_item("RetroBlox Level Builder (ProBuilder)...", _on_toggle_builder_panel)
	add_tool_menu_item("RetroBlox Custom Nodes Library...", _on_open_custom_nodes)
	add_tool_menu_item("RetroBlox Generate Scene Occluders", _on_generate_scene_occluders)
	add_tool_menu_item("RetroBlox Import Roblox Animation (.rbxm)...", _on_import_rbxm_anim)

	var sel: EditorSelection = get_editor_interface().get_selection()
	if sel != null and not sel.selection_changed.is_connected(_on_selection_changed):
		sel.selection_changed.connect(_on_selection_changed)

	call_deferred("_hook_file_system_dock_popups")
	if has_method("add_context_menu_plugin"):
		var cmp_scr: Script = load("res://addons/retroblox_studio/fs_context_menu_plugin.gd") as Script
		if cmp_scr != null:
			_fs_context_plugin = cmp_scr.new()
			_fs_context_plugin.set("plugin_ref", self)
			add_context_menu_plugin(1, _fs_context_plugin)


func _exit_tree() -> void:
	if _fs_context_plugin != null and has_method("remove_context_menu_plugin"):
		remove_context_menu_plugin(_fs_context_plugin)
		_fs_context_plugin = null
	var sel: EditorSelection = get_editor_interface().get_selection()
	if sel != null and sel.selection_changed.is_connected(_on_selection_changed):
		sel.selection_changed.disconnect(_on_selection_changed)
	remove_tool_menu_item("RetroBlox Toolbox...")
	remove_tool_menu_item("RetroBlox Publish to Toolbox...")
	remove_tool_menu_item("RetroBlox Group into Folder...")
	remove_tool_menu_item("RetroBlox Publish Folder to Toolbox...")
	remove_tool_menu_item("RetroBlox Player Settings...")
	remove_tool_menu_item("RetroBlox Hider/Unhider Node...")
	remove_tool_menu_item("RetroBlox Add Lighting to Scene (Roblox HD)")
	remove_tool_menu_item("RetroBlox Lighting Presets & Upload...")
	remove_tool_menu_item("RetroBlox Level Builder (ProBuilder)...")
	remove_tool_menu_item("RetroBlox Custom Nodes Library...")
	remove_tool_menu_item("RetroBlox Generate Scene Occluders")
	remove_tool_menu_item("RetroBlox Import Roblox Animation (.rbxm)...")
	if _gizmo_plugin != null:
		remove_node_3d_gizmo_plugin(_gizmo_plugin)
		_gizmo_plugin = null
	if _builder_panel != null:
		remove_control_from_docks(_builder_panel)
		_builder_panel.queue_free()
		_builder_panel = null
	if _custom_nodes_dialog != null:
		_custom_nodes_dialog.queue_free()
		_custom_nodes_dialog = null
	set_all_workspace_nodes_hidden(false)
	if _ribbon_root != null and is_instance_valid(_ribbon_root):
		if _ribbon_root.get_parent() != null:
			_ribbon_root.get_parent().remove_child(_ribbon_root)
		_ribbon_root.queue_free()
		_ribbon_root = null
	if _toolbar != null and is_instance_valid(_toolbar):
		remove_control_from_container(CONTAINER_SPATIAL_EDITOR_MENU, _toolbar)
		_toolbar.queue_free()
		_toolbar = null
	if _toolbox_dock != null:
		remove_control_from_docks(_toolbox_dock)
		_toolbox_dock.queue_free()
		_toolbox_dock = null
	if _toolbox_dialog != null:
		_toolbox_dialog.queue_free()
		_toolbox_dialog = null
		_toolbox_window_panel = null
	if _export_pkg_dialog != null:
		_export_pkg_dialog.queue_free()
		_export_pkg_dialog = null
	if _settings_dialog != null:
		_settings_dialog.queue_free()
		_settings_dialog = null
	if _hider_dialog != null:
		_hider_dialog.queue_free()
		_hider_dialog = null
	if _lighting_dialog != null:
		_lighting_dialog.queue_free()
		_lighting_dialog = null
	if _lighting_popup != null:
		_lighting_popup.queue_free()
		_lighting_popup = null


func _process(_delta: float) -> void:
	if _ribbon_collapsed and _ribbon_hover_open and _ribbon_root != null and is_instance_valid(_ribbon_root):
		var mp: Vector2 = _ribbon_root.get_viewport().get_mouse_position()
		var rect: Rect2 = _ribbon_root.get_global_rect().grow(6.0)
		if not rect.has_point(mp):
			_ribbon_hover_open = false
			_update_ribbon_visibility()
	var mouse_down: bool = Input.is_mouse_button_pressed(MOUSE_BUTTON_LEFT)
	var just_released: bool = _was_mouse_down and not mouse_down
	_was_mouse_down = mouse_down
	if not _snap_enabled or not just_released:
		return
	var fs: EditorFileSystem = get_editor_interface().get_resource_filesystem()
	if fs != null and fs.is_scanning():
		return
	var sel: EditorSelection = get_editor_interface().get_selection()
	if sel == null:
		return
	var selected_nodes: Array[Node] = sel.get_selected_nodes()
	if selected_nodes.is_empty():
		return
	var scene_root: Node = get_tree().edited_scene_root
	for node in selected_nodes:
		if node is Node3D and node != scene_root and is_instance_valid(node):
			_apply_move_and_scale_snap(node as Node3D, false)


func _on_selection_changed() -> void:
	var fs: EditorFileSystem = get_editor_interface().get_resource_filesystem()
	if fs != null and fs.is_scanning():
		return
	var sel: EditorSelection = get_editor_interface().get_selection()
	if sel == null:
		return
	var scene_root: Node = get_tree().edited_scene_root
	for node in sel.get_selected_nodes():
		if node != null and is_instance_valid(node) and node != scene_root:
			_unlink_single_part(node)


func _apply_move_and_scale_snap(n3: Node3D, mouse_down: bool) -> void:
	if _move_snap_studs > 0.0:
		var id_key: int = n3.get_instance_id()
		var cur_p: Vector3 = n3.position
		var prev_p: Vector3 = _last_positions.get(id_key, cur_p)
		if not cur_p.is_equal_approx(prev_p):
			var px: float = snappedf(cur_p.x, _move_snap_studs) if absf(cur_p.x - prev_p.x) > 0.0001 else cur_p.x
			var py: float = snappedf(cur_p.y, _move_snap_studs) if absf(cur_p.y - prev_p.y) > 0.0001 else cur_p.y
			var pz: float = snappedf(cur_p.z, _move_snap_studs) if absf(cur_p.z - prev_p.z) > 0.0001 else cur_p.z
			n3.position = Vector3(px, py, pz)
			_last_positions[id_key] = n3.position

	if _scale_snap_studs > 0.0 and not n3.scale.is_equal_approx(Vector3.ONE):
		var mi: MeshInstance3D = n3.get_node_or_null("MeshInstance3D") as MeshInstance3D
		var cs: CollisionShape3D = n3.get_node_or_null("CollisionShape3D") as CollisionShape3D
		if mi != null and mi.mesh is BoxMesh:
			var bm: BoxMesh = mi.mesh as BoxMesh
			var base_sz: Vector3 = bm.size
			var target_x: float = maxf(snappedf(base_sz.x * absf(n3.scale.x), _scale_snap_studs), _scale_snap_studs)
			var target_y: float = maxf(snappedf(base_sz.y * absf(n3.scale.y), _scale_snap_studs), _scale_snap_studs)
			var target_z: float = maxf(snappedf(base_sz.z * absf(n3.scale.z), _scale_snap_studs), _scale_snap_studs)
			if not mouse_down:
				bm.size = Vector3(target_x, target_y, target_z)
				if cs != null and cs.shape is BoxShape3D:
					(cs.shape as BoxShape3D).size = Vector3(target_x, target_y, target_z)
				n3.scale = Vector3.ONE
			else:
				n3.scale = Vector3(
					target_x / maxf(base_sz.x, 0.001),
					target_y / maxf(base_sz.y, 0.001),
					target_z / maxf(base_sz.z, 0.001)
				)
		elif mi != null and mi.mesh is PrismMesh:
			var pm: PrismMesh = mi.mesh as PrismMesh
			var base_sz2: Vector3 = pm.size
			var tx: float = maxf(snappedf(base_sz2.x * absf(n3.scale.x), _scale_snap_studs), _scale_snap_studs)
			var ty: float = maxf(snappedf(base_sz2.y * absf(n3.scale.y), _scale_snap_studs), _scale_snap_studs)
			var tz: float = maxf(snappedf(base_sz2.z * absf(n3.scale.z), _scale_snap_studs), _scale_snap_studs)
			if not mouse_down:
				pm.size = Vector3(tx, ty, tz)
				if cs != null and cs.shape is BoxShape3D:
					(cs.shape as BoxShape3D).size = Vector3(tx, ty, tz)
				n3.scale = Vector3.ONE
			else:
				n3.scale = Vector3(tx / maxf(base_sz2.x, 0.001), ty / maxf(base_sz2.y, 0.001), tz / maxf(base_sz2.z, 0.001))
		else:
			var sx: float = maxf(snappedf(absf(n3.scale.x), _scale_snap_studs), _scale_snap_studs)
			var sy: float = maxf(snappedf(absf(n3.scale.y), _scale_snap_studs), _scale_snap_studs)
			var sz: float = maxf(snappedf(absf(n3.scale.z), _scale_snap_studs), _scale_snap_studs)
			if not n3.scale.is_equal_approx(Vector3(sx, sy, sz)):
				n3.scale = Vector3(sx, sy, sz)

	if _rotate_snap_deg > 0.0:
		var rkey: int = n3.get_instance_id()
		var cur_r: Vector3 = n3.rotation_degrees
		var prev_r: Vector3 = _last_rotations.get(rkey, cur_r)
		if not cur_r.is_equal_approx(prev_r):
			var rx: float = snappedf(cur_r.x, _rotate_snap_deg) if absf(cur_r.x - prev_r.x) > 0.05 else cur_r.x
			var ry: float = snappedf(cur_r.y, _rotate_snap_deg) if absf(cur_r.y - prev_r.y) > 0.05 else cur_r.y
			var rz: float = snappedf(cur_r.z, _rotate_snap_deg) if absf(cur_r.z - prev_r.z) > 0.05 else cur_r.z
			n3.rotation_degrees = Vector3(rx, ry, rz)
			_last_rotations[rkey] = n3.rotation_degrees


func _register_custom_project_settings() -> void:
	_set_setting_default("player/movement/walk_speed", 16.0, TYPE_FLOAT, PROPERTY_HINT_RANGE, "1,200,1")
	_set_setting_default("player/movement/jump_power", 50.0, TYPE_FLOAT, PROPERTY_HINT_RANGE, "0,300,1")
	_set_setting_default("player/movement/gravity", 196.2, TYPE_FLOAT, PROPERTY_HINT_RANGE, "0,1000,1")
	_set_setting_default("player/movement/bunny_hop", true, TYPE_BOOL)
	_set_setting_default("player/health/max_health", 100.0, TYPE_FLOAT, PROPERTY_HINT_RANGE, "1,10000,1")
	_set_setting_default("player/health/health_regen_rate", 0.05, TYPE_FLOAT, PROPERTY_HINT_RANGE, "0,50,0.01")
	_set_setting_default("player/health/fall_damage_enabled", true, TYPE_BOOL)
	_set_setting_default("player/features/voice_chat", true, TYPE_BOOL)
	_set_setting_default("player/features/shift_lock", true, TYPE_BOOL)
	_set_setting_default("player/features/lose_item_when_dead", true, TYPE_BOOL)
	_set_setting_default("player/features/ragdoll_enabled", true, TYPE_BOOL)
	_set_setting_default("player/appearance/default_shirt", "", TYPE_STRING)
	_set_setting_default("player/appearance/default_pants", "", TYPE_STRING)
	_set_setting_default("world/baseplate/size", 512.0, TYPE_FLOAT, PROPERTY_HINT_RANGE, "64,4096,64")


func _set_setting_default(name: String, default_value: Variant, type: int, hint: int = PROPERTY_HINT_NONE, hint_string: String = "") -> void:
	if not ProjectSettings.has_setting(name):
		ProjectSettings.set_setting(name, default_value)
	ProjectSettings.set_initial_value(name, default_value)
	if ProjectSettings.has_method("set_as_basic"):
		ProjectSettings.set_as_basic(name, true)
	var info: Dictionary = {
		"name": name,
		"type": type,
		"hint": hint,
		"hint_string": hint_string
	}
	ProjectSettings.add_property_info(info)


func _make_ribbon_style(bg: Color, radius: int = 4, border: Color = Color(0, 0, 0, 0)) -> StyleBoxFlat:
	var sb := StyleBoxFlat.new()
	sb.bg_color = bg
	sb.set_corner_radius_all(radius)
	if border.a > 0.0:
		sb.set_border_width_all(1)
		sb.border_color = border
	sb.content_margin_left = 10
	sb.content_margin_right = 10
	sb.content_margin_top = 4
	sb.content_margin_bottom = 4
	return sb


func _get_ed_icon(icon_name: String) -> Texture2D:
	var base := get_editor_interface().get_base_control()
	if base != null and base.has_theme_icon(icon_name, "EditorIcons"):
		return base.get_theme_icon(icon_name, "EditorIcons")
	return null


func _get_rbx_icon(rbx_name: String, fallback_name: String) -> Texture2D:
	if _rbx_icon_cache.has(rbx_name):
		return _rbx_icon_cache[rbx_name]
	var abs_path := ProjectSettings.globalize_path("res://addons/retroblox_studio/icons/%s.svg" % rbx_name)
	if FileAccess.file_exists(abs_path):
		var img := Image.load_from_file(abs_path)
		if img != null and not img.is_empty():
			img.resize(24, 24, Image.INTERPOLATE_LANCZOS)
			var tex := ImageTexture.create_from_image(img)
			_rbx_icon_cache[rbx_name] = tex
			return tex
	var fb := _get_ed_icon(fallback_name)
	_rbx_icon_cache[rbx_name] = fb
	return fb


func _find_node_by_class(node: Node, target_class: String) -> Node:
	if node.get_class() == target_class:
		return node
	for ch in node.get_children():
		var found := _find_node_by_class(ch, target_class)
		if found != null:
			return found
	return null


func _find_3d_editor_root() -> Node:
	var base := get_editor_interface().get_base_control()
	if base == null:
		return null
	return _find_node_by_class(base, "Node3DEditor")


func _find_button_by_a11y(node: Node, target_name: String) -> Button:
	if node is Button and (node as Button).accessibility_name == target_name:
		return node as Button
	for ch in node.get_children():
		var found := _find_button_by_a11y(ch, target_name)
		if found != null:
			return found
	return null


func _activate_transform_tool(mode_name: String) -> void:
	var ed3d := _find_3d_editor_root()
	if ed3d == null:
		ed3d = get_editor_interface().get_base_control()
	if ed3d == null:
		return
	var btn := _find_button_by_a11y(ed3d, mode_name)
	if btn != null:
		btn.button_pressed = true
		btn.pressed.emit()
		return
	match mode_name:
		"Move Mode":
			_send_editor_key(KEY_1)
		"Rotate Mode":
			_send_editor_key(KEY_2)
		"Scale Mode":
			_send_editor_key(KEY_3)
		"Select Mode":
			_send_editor_key(KEY_4)


func _send_editor_key(keycode: Key) -> void:
	var ev_down := InputEventKey.new()
	ev_down.keycode = keycode
	ev_down.physical_keycode = keycode
	ev_down.pressed = true
	Input.parse_input_event(ev_down)
	var ev_up := InputEventKey.new()
	ev_up.keycode = keycode
	ev_up.physical_keycode = keycode
	ev_up.pressed = false
	Input.parse_input_event(ev_up)


func _make_ribbon_action_btn(label: String, icon_name: String, tip: String, cb: Callable, rbx_icon: String = "") -> Button:
	var b := Button.new()
	b.text = label
	b.tooltip_text = tip
	b.flat = true
	b.icon = _get_rbx_icon(rbx_icon, icon_name) if rbx_icon != "" else _get_ed_icon(icon_name)
	b.icon_alignment = HORIZONTAL_ALIGNMENT_CENTER
	b.vertical_icon_alignment = VERTICAL_ALIGNMENT_TOP
	b.expand_icon = false
	b.custom_minimum_size = Vector2(56, 52)
	b.add_theme_font_size_override("font_size", 11)
	b.add_theme_color_override("font_color", Color(0.92, 0.94, 0.97))
	b.add_theme_stylebox_override("hover", _make_ribbon_style(Color(0.24, 0.25, 0.28), 5))
	b.add_theme_stylebox_override("pressed", _make_ribbon_style(Color(0.18, 0.36, 0.56), 5))
	b.pressed.connect(cb)
	return b


func _make_ribbon_menu_btn(label: String, icon_name: String, tip: String, rbx_icon: String = "") -> MenuButton:
	var mb := MenuButton.new()
	mb.text = label
	mb.tooltip_text = tip
	mb.flat = true
	mb.icon = _get_rbx_icon(rbx_icon, icon_name) if rbx_icon != "" else _get_ed_icon(icon_name)
	mb.icon_alignment = HORIZONTAL_ALIGNMENT_CENTER
	mb.vertical_icon_alignment = VERTICAL_ALIGNMENT_TOP
	mb.expand_icon = false
	mb.custom_minimum_size = Vector2(56, 52)
	mb.add_theme_font_size_override("font_size", 11)
	mb.add_theme_color_override("font_color", Color(0.92, 0.94, 0.97))
	mb.add_theme_stylebox_override("hover", _make_ribbon_style(Color(0.24, 0.25, 0.28), 5))
	mb.add_theme_stylebox_override("pressed", _make_ribbon_style(Color(0.18, 0.36, 0.56), 5))
	return mb


func _update_ribbon_visibility() -> void:
	if _ribbon_pages_holder != null and is_instance_valid(_ribbon_pages_holder):
		_ribbon_pages_holder.visible = (not _ribbon_collapsed) or _ribbon_hover_open


func _on_ribbon_tab_gui_input(ev: InputEvent, tab_name: String) -> void:
	if ev is InputEventMouseButton:
		var mb := ev as InputEventMouseButton
		if mb.button_index == MOUSE_BUTTON_LEFT and mb.pressed and mb.double_click:
			_ribbon_collapsed = not _ribbon_collapsed
			_ribbon_hover_open = false
			_switch_ribbon_tab(tab_name)
			_update_ribbon_visibility()


func _on_ribbon_tab_hover(tab_name: String) -> void:
	if _ribbon_collapsed:
		_switch_ribbon_tab(tab_name)
		_ribbon_hover_open = true
		_update_ribbon_visibility()


func _switch_ribbon_tab(tab_name: String) -> void:
	_ribbon_active_tab = tab_name
	for k in _ribbon_pages.keys():
		var pg: Control = _ribbon_pages[k] as Control
		if pg != null:
			pg.visible = (String(k) == tab_name)
	for k in _ribbon_tabs.keys():
		var tb: Button = _ribbon_tabs[k] as Button
		if tb != null:
			var active := (String(k) == tab_name)
			tb.add_theme_stylebox_override(
				"normal",
				_make_ribbon_style(Color(0.23, 0.24, 0.27) if active else Color(0, 0, 0, 0), 6)
			)
			tb.add_theme_color_override(
				"font_color",
				Color(1.0, 1.0, 1.0) if active else Color(0.75, 0.78, 0.82)
			)


func _on_set_main_scene_pressed() -> void:
	var root := get_editor_interface().get_edited_scene_root()
	if root == null:
		push_warning("RetroBlox Studio: Open and save a scene first before setting it as the Main Scene.")
		return
	var scene_path := root.scene_file_path
	if scene_path.is_empty():
		push_warning("RetroBlox Studio: Save the current scene first (Ctrl+S), then click Set Main Scene.")
		return
	ProjectSettings.set_setting("application/run/main_scene", scene_path)
	var err := ProjectSettings.save()
	if err == OK:
		print("RetroBlox Studio: Main Scene set to ", scene_path)
		if _main_scene_status_btn != null:
			_main_scene_status_btn.tooltip_text = "Main Scene: " + scene_path
			_main_scene_status_btn.text = "Main: OK"
	else:
		push_error("RetroBlox Studio: Failed to save project.godot (err %d)" % err)


func _on_ribbon_color_changed(col: Color) -> void:
	var sel := get_editor_interface().get_selection()
	if sel == null:
		return
	for node in sel.get_selected_nodes():
		if node is Node3D:
			var targets: Array[MeshInstance3D] = []
			if node is MeshInstance3D:
				targets.append(node as MeshInstance3D)
			var mi := node.get_node_or_null("MeshInstance3D") as MeshInstance3D
			if mi != null and not targets.has(mi):
				targets.append(mi)
			for m in targets:
				var mat: Material = m.material_override
				if mat == null and m.mesh != null and m.mesh.get_surface_count() > 0:
					mat = m.get_active_material(0)
				if mat is StandardMaterial3D:
					var sm := (mat as StandardMaterial3D).duplicate() as StandardMaterial3D
					sm.albedo_color = col
					m.material_override = sm
				elif mat is ShaderMaterial:
					var shm := (mat as ShaderMaterial).duplicate() as ShaderMaterial
					shm.set_shader_parameter("albedo", col)
					shm.set_shader_parameter("base_color", col)
					shm.set_shader_parameter("albedo_color", col)
					shm.set_shader_parameter("tint", col)
					shm.set_shader_parameter("color", col)
					m.material_override = shm
				else:
					var nm := StandardMaterial3D.new()
					nm.albedo_color = col
					m.material_override = nm
			if node is CSGShape3D:
				var csg := node as CSGShape3D
				var cmat := StandardMaterial3D.new()
				cmat.albedo_color = col
				csg.material = cmat


func _populate_part_popup(popup: PopupMenu) -> void:
	popup.add_item("Block (4 x 1.2 x 2)", 0)
	popup.add_item("Brick (4 x 2 x 2)", 1)
	popup.add_item("Small Brick (2 x 1 x 1)", 7)
	popup.add_item("Plate (4 x 0.4 x 4)", 2)
	popup.add_item("Sphere Brick (4 x 4 x 4)", 4)
	popup.add_item("Small Sphere (2 x 2 x 2)", 8)
	popup.add_item("Triangle (4 x 2 x 2)", 9)
	popup.add_item("Wedge (4 x 2 x 4)", 5)
	popup.add_item("Cylinder (4 x 2 x 4)", 3)
	popup.add_separator()
	popup.add_item("Hollow Circle / Pipe (4 x 2 x 4)", 10)
	popup.add_item("Hollow Cube (4 x 4 x 4)", 11)
	popup.add_item("Hollow Triangle (4 x 2 x 4)", 12)
	popup.add_separator()
	popup.add_item("CSG Union (Merge Shapes)", 20)
	popup.add_item("CSG Subtract (Negative Cutter)", 21)
	popup.add_separator()
	popup.add_item("Truss / Ladder (3 x 20 x 0.8)", 6)
	popup.id_pressed.connect(_on_part_selected)


func _populate_gear_popup(ipop: PopupMenu) -> void:
	ipop.add_item("Random Gear Spawner", 0)
	ipop.add_separator()
	ipop.add_item("Speed Coil Spawner", 1)
	ipop.add_item("Gravity Coil Spawner", 2)
	ipop.add_item("Fusion Coil Spawner", 3)
	ipop.add_item("Heal Coil Spawner", 4)
	ipop.add_item("Linked Sword Spawner", 5)
	ipop.add_item("Flame Sword Spawner", 6)
	ipop.add_item("Slow Sword Spawner", 7)
	ipop.add_item("Super Sword Spawner", 8)
	ipop.add_item("Swelling Ball Spawner", 9)
	ipop.add_item("Healing Potion Spawner", 10)
	ipop.add_item("Big Head Potion Spawner", 11)
	ipop.add_item("Flying Carpet Spawner", 12)
	ipop.add_item("Hyperlaser Gun Spawner", 13)
	ipop.add_item("Rocket Launcher Spawner", 14)
	ipop.add_item("Subspace Tripmine Spawner", 15)
	ipop.add_item("Medkit Spawner", 16)
	ipop.add_item("Hamburger Spawner", 17)
	ipop.add_item("Spicy Sauce Spawner", 18)
	ipop.add_item("Bloxy Cola Spawner", 19)
	ipop.add_item("Classic Timebomb Spawner", 20)
	ipop.add_separator()
	ipop.add_item("Spawn All 20 Gears in World", 99)
	ipop.id_pressed.connect(_on_item_spawner_selected)


func _populate_studs_popup(sp_pop: PopupMenu) -> void:
	sp_pop.add_item("Full Studs (All Sides: ON/OFF)", 0)
	sp_pop.add_item("Top Studs (Toggle)", 1)
	sp_pop.add_item("Bottom Studs (Toggle)", 2)
	sp_pop.add_item("Left Studs (Toggle)", 3)
	sp_pop.add_item("Right Studs (Toggle)", 4)
	sp_pop.add_item("Front / Back Studs (Toggle)", 5)
	sp_pop.add_item("No Studs (Smooth Plastic)", 6)
	sp_pop.add_item("Default (Top Studs Only)", 7)
	sp_pop.id_pressed.connect(_on_surface_studs_selected)


func _populate_pad_popup(ppop: PopupMenu) -> void:
	ppop.add_item("Jump Pad (Yellow Bounce)", 0)
	ppop.add_item("Speed Boost Pad (Blue Boost)", 1)
	ppop.add_item("Lava Kill Pad (Red Hazard)", 2)
	ppop.add_item("Ice Slide Pad (Cyan Low-Friction)", 3)
	ppop.add_item("Checkpoint Pad (Green Spawn)", 4)
	ppop.add_item("Heal Pad (Emerald Regen)", 5)
	ppop.add_separator()
	ppop.add_item("VIP GamePass Touch Pad (75 Tix Popup)", 6)
	ppop.id_pressed.connect(_on_interactive_pad_selected)


func _populate_perf_popup(pf_pop: PopupMenu) -> void:
	pf_pop.add_item("Quality: Epic (Ultra)", 0)
	pf_pop.add_item("Quality: High (Standard)", 1)
	pf_pop.add_item("Quality: Medium (Balanced)", 2)
	pf_pop.add_item("Quality: Low (Toaster / Old PC Mode)", 3)
	pf_pop.add_separator()
	pf_pop.add_item("Toggle In-Editor Occlusion Culling", 10)
	pf_pop.add_item("Toggle Low-Processor Mode", 11)
	pf_pop.add_item("Set Max FPS: 30", 20)
	pf_pop.add_item("Set Max FPS: 60", 21)
	pf_pop.add_item("Set Max FPS: Uncapped (144)", 22)
	pf_pop.add_separator()
	pf_pop.add_item("Generate Scene Occluders", 30)
	pf_pop.id_pressed.connect(_on_perf_menu_selected)


func _create_toolbar() -> void:
	var root_panel := PanelContainer.new()
	root_panel.name = "RetroBloxStudioRibbon"
	root_panel.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	var root_bg := StyleBoxFlat.new()
	root_bg.bg_color = Color(0.145, 0.149, 0.165)
	root_bg.border_width_bottom = 1
	root_bg.border_color = Color(0.08, 0.085, 0.095)
	root_bg.content_margin_left = 8
	root_bg.content_margin_right = 8
	root_bg.content_margin_top = 4
	root_bg.content_margin_bottom = 4
	root_panel.add_theme_stylebox_override("panel", root_bg)

	var vbox := VBoxContainer.new()
	vbox.add_theme_constant_override("separation", 4)
	root_panel.add_child(vbox)

	# Row 1: Roblox Studio Ribbon Tabs (Home | Model | Avatar)
	var tab_row := HBoxContainer.new()
	tab_row.alignment = BoxContainer.ALIGNMENT_CENTER
	tab_row.add_theme_constant_override("separation", 8)
	vbox.add_child(tab_row)

	for tab_name in ["Home", "Model", "Avatar", "View"]:
		var tb := Button.new()
		tb.text = tab_name
		tb.flat = false
		tb.custom_minimum_size = Vector2(78, 24)
		tb.add_theme_font_size_override("font_size", 12)
		tb.add_theme_stylebox_override("hover", _make_ribbon_style(Color(0.20, 0.21, 0.24), 6))
		tb.pressed.connect(_switch_ribbon_tab.bind(tab_name))
		tb.gui_input.connect(_on_ribbon_tab_gui_input.bind(tab_name))
		tb.mouse_entered.connect(_on_ribbon_tab_hover.bind(tab_name))
		tb.tooltip_text = "Click to switch tab • Double-click to auto-hide/pin ribbon"
		tab_row.add_child(tb)
		_ribbon_tabs[tab_name] = tb

	# Row 2: Active Tab Content Pages
	var pages_holder := Control.new()
	pages_holder.custom_minimum_size = Vector2(0, 52)
	pages_holder.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	vbox.add_child(pages_holder)
	_ribbon_pages_holder = pages_holder

	# --- HOME TAB ---
	var home_row := HBoxContainer.new()
	home_row.alignment = BoxContainer.ALIGNMENT_CENTER
	home_row.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	home_row.add_theme_constant_override("separation", 3)
	pages_holder.add_child(home_row)
	_ribbon_pages["Home"] = home_row

	home_row.add_child(_make_ribbon_action_btn("Select", "ToolSelect", "Select Tool (4)", func() -> void: _activate_transform_tool("Select Mode"), "select"))
	home_row.add_child(_make_ribbon_action_btn("Move", "ToolMove", "Move Tool (1)", func() -> void: _activate_transform_tool("Move Mode"), "move"))
	home_row.add_child(_make_ribbon_action_btn("Rotate", "ToolRotate", "Rotate Tool (2)", func() -> void: _activate_transform_tool("Rotate Mode"), "rotate"))
	home_row.add_child(_make_ribbon_action_btn("Scale", "ToolScale", "Scale Tool (3)", func() -> void: _activate_transform_tool("Scale Mode"), "scale"))
	home_row.add_child(VSeparator.new())

	var home_part := _make_ribbon_menu_btn("Part", "MeshInstance3D", "Insert a Roblox Part shape", "part")
	_populate_part_popup(home_part.get_popup())
	home_row.add_child(home_part)

	home_row.add_child(_make_ribbon_action_btn("Terrain", "GridMap", "Open Dockable BuildersUI / Level Builder (B)", _on_toggle_builder_panel, "terrain"))

	var home_char := _make_ribbon_menu_btn("Character", "CharacterBody3D", "Spawn Gears & Character items", "character")
	_populate_gear_popup(home_char.get_popup())
	home_row.add_child(home_char)

	home_row.add_child(_make_ribbon_action_btn("GUI", "Control", "Insert Custom Nodes / UI / Triggers", _on_open_custom_nodes, "gui"))
	home_row.add_child(_make_ribbon_action_btn("Script", "Script", "Open Script Editor", func() -> void:
		get_editor_interface().set_main_screen_editor("Script")
	, "script"))
	home_row.add_child(_make_ribbon_action_btn("Import 3D", "Load", "Export / Package .rbxpkg for RetroBlox", _on_open_export_rbxpkg, "import3d"))

	home_row.add_child(VSeparator.new())

	var home_mat := _make_ribbon_menu_btn("Material", "StandardMaterial3D", "Apply Studs / Smooth Plastic materials", "material")
	_populate_studs_popup(home_mat.get_popup())
	home_row.add_child(home_mat)

	var color_vb := VBoxContainer.new()
	color_vb.alignment = BoxContainer.ALIGNMENT_CENTER
	color_vb.custom_minimum_size = Vector2(54, 52)
	var color_btn := ColorPickerButton.new()
	color_btn.color = Color(0.64, 0.64, 0.65)
	color_btn.custom_minimum_size = Vector2(36, 26)
	color_btn.size_flags_horizontal = Control.SIZE_SHRINK_CENTER
	color_btn.tooltip_text = "Change color of selected Part(s)"
	color_btn.color_changed.connect(_on_ribbon_color_changed)
	color_vb.add_child(color_btn)
	var color_lbl := Label.new()
	color_lbl.text = "Color"
	color_lbl.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	color_lbl.add_theme_font_size_override("font_size", 11)
	color_lbl.add_theme_color_override("font_color", Color(0.92, 0.94, 0.97))
	color_vb.add_child(color_lbl)
	home_row.add_child(color_vb)

	home_row.add_child(_make_ribbon_action_btn("Group", "Folder", "Create Folder or Group selected nodes", _on_create_or_group_folder, "group"))
	home_row.add_child(VSeparator.new())
	home_row.add_child(_make_ribbon_action_btn("Lighting", "DirectionalLight3D", "Community Lighting Presets & Upload", _on_toggle_lighting_presets_menu, "lighting"))
	home_row.add_child(_make_ribbon_action_btn("Toolbox", "AssetLib", "Open RetroBlox Cloud Toolbox", _on_open_toolbox_window, "toolbox"))
	home_row.add_child(_make_ribbon_action_btn("Publish", "ArrowUp", "Publish selected Model/Scene to Toolbox", _on_save_selected_to_toolbox, "publish"))

	_main_scene_status_btn = _make_ribbon_action_btn("Main Scene", "Play", "Set the currently open scene as the Main Scene when you hit Play", _on_set_main_scene_pressed, "play")
	home_row.add_child(_main_scene_status_btn)

	# --- MODEL TAB ---
	var model_row := HBoxContainer.new()
	model_row.alignment = BoxContainer.ALIGNMENT_CENTER
	model_row.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	model_row.add_theme_constant_override("separation", 5)
	pages_holder.add_child(model_row)
	_ribbon_pages["Model"] = model_row

	_snap_toggle_btn = _make_ribbon_action_btn("Studs:ON", "SnapGrid", "Toggle Move, Scale & Rotate Stud Snapping", _on_toggle_snap_pressed, "snap")
	model_row.add_child(_snap_toggle_btn)

	var mv_lbl := Label.new()
	mv_lbl.text = "Move:"
	mv_lbl.add_theme_font_size_override("font_size", 11)
	model_row.add_child(mv_lbl)
	_move_snap_spin = SpinBox.new()
	_move_snap_spin.min_value = 0.001
	_move_snap_spin.max_value = 100000.0
	_move_snap_spin.step = 0.001
	_move_snap_spin.custom_arrow_step = 0.25
	_move_snap_spin.allow_greater = true
	_move_snap_spin.value = _move_snap_studs
	_move_snap_spin.custom_minimum_size = Vector2(72, 28)
	_move_snap_spin.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	_move_snap_spin.tooltip_text = "Move Snap in Studs"
	_move_snap_spin.value_changed.connect(func(v: float) -> void: _move_snap_studs = maxf(0.001, v))
	model_row.add_child(_move_snap_spin)

	var sc_lbl := Label.new()
	sc_lbl.text = "Scale:"
	sc_lbl.add_theme_font_size_override("font_size", 11)
	model_row.add_child(sc_lbl)
	_scale_snap_spin = SpinBox.new()
	_scale_snap_spin.min_value = 0.001
	_scale_snap_spin.max_value = 100000.0
	_scale_snap_spin.step = 0.001
	_scale_snap_spin.custom_arrow_step = 0.25
	_scale_snap_spin.allow_greater = true
	_scale_snap_spin.value = _scale_snap_studs
	_scale_snap_spin.custom_minimum_size = Vector2(72, 28)
	_scale_snap_spin.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	_scale_snap_spin.tooltip_text = "Scale Snap in Studs (bakes on release)"
	_scale_snap_spin.value_changed.connect(func(v: float) -> void: _scale_snap_studs = maxf(0.001, v))
	model_row.add_child(_scale_snap_spin)

	var rot_lbl := Label.new()
	rot_lbl.text = "Rotate:"
	rot_lbl.add_theme_font_size_override("font_size", 11)
	model_row.add_child(rot_lbl)
	_rotate_snap_spin = SpinBox.new()
	_rotate_snap_spin.min_value = 0.1
	_rotate_snap_spin.max_value = 180.0
	_rotate_snap_spin.step = 1.0
	_rotate_snap_spin.custom_arrow_step = 5.0
	_rotate_snap_spin.value = _rotate_snap_deg
	_rotate_snap_spin.custom_minimum_size = Vector2(68, 28)
	_rotate_snap_spin.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	_rotate_snap_spin.tooltip_text = "Rotate Snap in Degrees (e.g. 15, 45, 90)"
	_rotate_snap_spin.value_changed.connect(func(v: float) -> void: _rotate_snap_deg = maxf(0.1, v))
	model_row.add_child(_rotate_snap_spin)

	model_row.add_child(VSeparator.new())

	var model_part := _make_ribbon_menu_btn("Part", "MeshInstance3D", "Insert a Part shape", "part")
	_populate_part_popup(model_part.get_popup())
	model_row.add_child(model_part)

	var pad_menu := _make_ribbon_menu_btn("+Pad", "CollisionShape3D", "Insert Interactive Gameplay Pad", "pad")
	_populate_pad_popup(pad_menu.get_popup())
	model_row.add_child(pad_menu)

	model_row.add_child(_make_ribbon_action_btn("Unlink", "Unlinked", "Make Mesh/Material/Shape unique", _on_unlink_selected_pressed, "unlink"))
	model_row.add_child(_make_ribbon_action_btn("Hide", "GuiVisibilityHidden", "Hide selected nodes in Explorer", hide_selected_workspace_nodes, "hide"))
	model_row.add_child(_make_ribbon_action_btn("Hider", "GuiVisibilityVisible", "Open Hider/Unhider Panel", _on_open_hider_dialog, "hide"))
	model_row.add_child(_make_ribbon_action_btn("Main Scene", "Play", "Set current scene as Main Scene", _on_set_main_scene_pressed, "play"))

	# --- AVATAR TAB ---
	var avatar_row := HBoxContainer.new()
	avatar_row.alignment = BoxContainer.ALIGNMENT_CENTER
	avatar_row.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	avatar_row.add_theme_constant_override("separation", 6)
	pages_holder.add_child(avatar_row)
	_ribbon_pages["Avatar"] = avatar_row

	var av_gear := _make_ribbon_menu_btn("+Gear", "ToolMove", "Spawn Gears", "character")
	_populate_gear_popup(av_gear.get_popup())
	avatar_row.add_child(av_gear)

	avatar_row.add_child(_make_ribbon_action_btn("Settings", "Tools", "Player WalkSpeed, JumpPower, Gravity & Health", _on_open_player_settings, "settings"))
	avatar_row.add_child(VSeparator.new())
	avatar_row.add_child(_make_ribbon_action_btn("Lighting", "DirectionalLight3D", "Add Roblox HD Lighting", _on_add_lighting_to_scene_pressed, "lighting"))

	_lighting_presets_btn = _make_ribbon_action_btn("Presets", "Environment", "Browse Lighting Presets", _on_toggle_lighting_presets_menu, "lighting")
	avatar_row.add_child(_lighting_presets_btn)

	var perf_btn := _make_ribbon_menu_btn("Perf", "StatusSuccess", "Editor Quality & Toaster Mode", "settings")
	_populate_perf_popup(perf_btn.get_popup())
	avatar_row.add_child(perf_btn)

	avatar_row.add_child(_make_ribbon_action_btn("Export", "Save", "Export .rbxpkg package", _on_open_export_rbxpkg, "publish"))

	# --- VIEW TAB (holds Godot's real 3D toolbar: Snap, Sun, Env, Transform, View) ---
	var view_row := HBoxContainer.new()
	view_row.alignment = BoxContainer.ALIGNMENT_CENTER
	view_row.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	view_row.add_theme_constant_override("separation", 6)
	view_row.name = "ViewTabRow"
	pages_holder.add_child(view_row)
	_ribbon_pages["View"] = view_row

	_switch_ribbon_tab("Home")

	_ribbon_root = root_panel
	call_deferred("_mount_ribbon_at_top")


func _mount_ribbon_at_top() -> void:
	if _ribbon_root == null or not is_instance_valid(_ribbon_root):
		return
	var base := get_editor_interface().get_base_control()
	if base != null:
		for ch in base.get_children():
			if ch is VBoxContainer and ch.get_child_count() >= 2:
				ch.add_child(_ribbon_root)
				ch.move_child(_ribbon_root, 1)
				call_deferred("_move_godot_3d_toolbar_into_ribbon")
				return
	add_control_to_container(CONTAINER_SPATIAL_EDITOR_MENU, _ribbon_root)
	_toolbar = _ribbon_root


func _move_godot_3d_toolbar_into_ribbon() -> void:
	if _ribbon_root == null or not is_instance_valid(_ribbon_root):
		return
	var ed3d := _find_3d_editor_root()
	if ed3d == null:
		return
	var move_btn := _find_button_by_a11y(ed3d, "Move Mode")
	if move_btn == null:
		return
	# Walk up ONLY inside Node3DEditor to its HFlowContainer (main_flow)
	var cur: Node = move_btn
	var main_flow: Control = null
	var old_margin: Control = null
	while cur != null and cur != ed3d:
		if cur is HFlowContainer:
			main_flow = cur as Control
			if cur.get_parent() is MarginContainer:
				old_margin = cur.get_parent() as Control
			break
		cur = cur.get_parent()
	if main_flow == null:
		return
	var view_row := _ribbon_pages.get("View", null) as HBoxContainer
	if view_row != null:
		main_flow.reparent(view_row)
		main_flow.show()
		main_flow.size_flags_horizontal = Control.SIZE_SHRINK_CENTER
		main_flow.size_flags_vertical = Control.SIZE_SHRINK_CENTER
		if old_margin != null:
			old_margin.visible = false
			old_margin.custom_minimum_size = Vector2.ZERO
	# Default to pure Move Mode (NOT combined Move+Rotate Transform Mode)
	call_deferred("_activate_transform_tool", "Move Mode")


func _expand_spatial_menu_container() -> void:
	if _toolbar != null and is_instance_valid(_toolbar) and _toolbar.get_parent() is Control:
		var p: Control = _toolbar.get_parent() as Control
		p.size_flags_horizontal = Control.SIZE_EXPAND_FILL


func _on_add_lighting_to_scene_pressed() -> void:
	apply_lighting_preset_by_id("roblox_hd")


func _on_toggle_lighting_presets_menu() -> void:
	var lp: PopupPanel = _ensure_lighting_popup()
	if lp == null:
		return
	if lp.visible:
		lp.hide()
		return
	var screen_pos: Vector2i = Vector2i(0, 0)
	if _lighting_presets_btn != null and is_instance_valid(_lighting_presets_btn):
		var gp: Vector2 = _lighting_presets_btn.get_screen_position()
		screen_pos = Vector2i(int(gp.x), int(gp.y + _lighting_presets_btn.size.y + 4))
	lp.call("open_menu", screen_pos)


func _ensure_lighting_popup() -> PopupPanel:
	if _lighting_popup == null or not is_instance_valid(_lighting_popup):
		if ResourceLoader.exists(LIGHTING_POPUP_PATH):
			var lp_scr: Script = load(LIGHTING_POPUP_PATH) as Script
			if lp_scr != null:
				_lighting_popup = lp_scr.new() as PopupPanel
				_lighting_popup.set("plugin", self)
				_lighting_popup.set("lighting_dialog", _ensure_lighting_dialog())
				_lighting_popup.connect("upload_requested", _on_open_lighting_upload)
				_lighting_popup.connect("manage_requested", _on_open_lighting_dialog)
				get_editor_interface().get_base_control().add_child(_lighting_popup)
	return _lighting_popup


func _on_open_lighting_upload() -> void:
	var ld: AcceptDialog = _ensure_lighting_dialog()
	if ld != null and is_instance_valid(ld):
		ld.popup_centered(Vector2i(860, 640))
		if ld.has_method("open_upload_tab"):
			ld.call("open_upload_tab")


func _on_lighting_preset_menu_selected(id: int) -> void:
	match id:
		0:
			apply_lighting_preset_by_id("roblox_hd")
		1:
			apply_lighting_preset_by_id("sunset")
		2:
			apply_lighting_preset_by_id("midnight")
		3:
			apply_lighting_preset_by_id("overcast")
		4:
			apply_lighting_preset_by_id("cyberpunk")
		10:
			_on_open_lighting_dialog()


func _on_open_lighting_dialog() -> void:
	var ld: AcceptDialog = _ensure_lighting_dialog()
	if ld != null and is_instance_valid(ld):
		ld.popup_centered(Vector2i(860, 640))


func _ensure_lighting_dialog() -> AcceptDialog:
	if _lighting_dialog == null or not is_instance_valid(_lighting_dialog):
		if ResourceLoader.exists(LIGHTING_DIALOG_PATH):
			var ld_scr: Script = load(LIGHTING_DIALOG_PATH) as Script
			if ld_scr != null:
				_lighting_dialog = ld_scr.new() as AcceptDialog
				_lighting_dialog.set("plugin", self)
				get_editor_interface().get_base_control().add_child(_lighting_dialog)
	return _lighting_dialog


func apply_lighting_preset_by_id(preset_id: String) -> void:
	var ld: AcceptDialog = _ensure_lighting_dialog()
	if ld != null and is_instance_valid(ld) and ld.has_method("apply_preset_by_id"):
		ld.call("apply_preset_by_id", preset_id)


func _on_open_toolbox_window() -> void:
	if _toolbox_dialog == null or not is_instance_valid(_toolbox_dialog):
		if ResourceLoader.exists(TOOLBOX_DOCK_PATH):
			var tb_scr: Script = load(TOOLBOX_DOCK_PATH) as Script
			if tb_scr != null:
				var base_ctrl: Control = get_editor_interface().get_base_control()
				_toolbox_dialog = AcceptDialog.new()
				_toolbox_dialog.title = "RetroBlox Toolbox — Marketplace, Inventory & Creations"
				_toolbox_dialog.ok_button_text = "Close Toolbox"
				_toolbox_dialog.size = Vector2i(780, 560)
				_toolbox_dialog.min_size = Vector2i(360, 300)
				_toolbox_dialog.unresizable = false
				_toolbox_window_panel = tb_scr.new() as Control
				_toolbox_window_panel.set("plugin", self)
				_toolbox_window_panel.set("is_window_instance", true)
				_toolbox_window_panel.custom_minimum_size = Vector2(740, 480)
				if _toolbox_dock != null:
					_toolbox_window_panel.set("peer_toolbox", _toolbox_dock)
					_toolbox_dock.set("peer_toolbox", _toolbox_window_panel)
				_toolbox_dialog.close_requested.connect(_on_close_toolbox_window)
				_toolbox_dialog.canceled.connect(_on_close_toolbox_window)
				_toolbox_dialog.confirmed.connect(_on_close_toolbox_window)
				_toolbox_dialog.add_child(_toolbox_window_panel)
				base_ctrl.add_child(_toolbox_dialog)
	if _toolbox_window_panel != null and is_instance_valid(_toolbox_window_panel):
		if _toolbox_window_panel.has_method("reload_catalog"):
			_toolbox_window_panel.call("reload_catalog")
	if _toolbox_dialog != null and is_instance_valid(_toolbox_dialog):
		if _toolbox_dialog.visible:
			_toolbox_dialog.hide()
		else:
			_toolbox_dialog.popup_centered(Vector2i(780, 560))


func _on_close_toolbox_window() -> void:
	if _toolbox_dialog != null and is_instance_valid(_toolbox_dialog):
		_toolbox_dialog.hide()


func _on_open_export_rbxpkg() -> void:
	if _export_pkg_dialog != null and is_instance_valid(_export_pkg_dialog):
		_export_pkg_dialog.popup_centered_ratio(0.60)


func _on_export_rbxpkg_file_selected(out_path: String) -> void:
	var scene_root: Node = get_tree().edited_scene_root
	if scene_root == null:
		return
	var loader_scr: Script = load("res://scripts/core/scene_package_loader.gd") as Script
	if loader_scr != null:
		loader_scr.call("save_scene_to_rbxpkg_file", scene_root, out_path)


func _on_save_selected_to_toolbox() -> void:
	if get_editor_interface() != null:
		var paths: PackedStringArray = get_editor_interface().get_selected_paths()
		for p in paths:
			var gp: String = ProjectSettings.globalize_path(p)
			if DirAccess.dir_exists_absolute(gp) and not FileAccess.file_exists(gp):
				_on_publish_fs_folder_path(p)
				return
	if _toolbox_window_panel != null and is_instance_valid(_toolbox_window_panel):
		if _toolbox_window_panel.has_method("open_publish_dialog_for_selection"):
			_toolbox_window_panel.call("open_publish_dialog_for_selection")
			return
	if _toolbox_dock != null and is_instance_valid(_toolbox_dock):
		if _toolbox_dock.has_method("open_publish_dialog_for_selection"):
			_toolbox_dock.call("open_publish_dialog_for_selection")


func _on_publish_fs_folder_path(folder_path: String) -> void:
	if _toolbox_window_panel != null and is_instance_valid(_toolbox_window_panel):
		if _toolbox_window_panel.has_method("open_publish_dialog_for_fs_folder"):
			_toolbox_window_panel.call("open_publish_dialog_for_fs_folder", folder_path)
			return
	if _toolbox_dock != null and is_instance_valid(_toolbox_dock):
		if _toolbox_dock.has_method("open_publish_dialog_for_fs_folder"):
			_toolbox_dock.call("open_publish_dialog_for_fs_folder", folder_path)


func _hook_file_system_dock_popups() -> void:
	if get_editor_interface() == null:
		return
	var fsd: Control = get_editor_interface().get_file_system_dock()
	if fsd == null:
		return
	_fs_popups.clear()
	_collect_popups_recursive(fsd, _fs_popups)
	for pop in _fs_popups:
		if not pop.about_to_popup.is_connected(_on_fs_popup_about.bind(pop)):
			pop.about_to_popup.connect(_on_fs_popup_about.bind(pop))
		if not pop.id_pressed.is_connected(_on_fs_popup_id_pressed):
			pop.id_pressed.connect(_on_fs_popup_id_pressed)


func _collect_popups_recursive(node: Node, out_popups: Array[PopupMenu]) -> void:
	if node is PopupMenu:
		out_popups.append(node as PopupMenu)
	for ch in node.get_children():
		_collect_popups_recursive(ch, out_popups)


func _on_fs_popup_about(pop: PopupMenu) -> void:
	var idx: int = pop.get_item_index(RBX_FS_MENU_ID)
	if idx >= 0:
		pop.remove_item(idx)
	if get_editor_interface() == null:
		return
	var paths: PackedStringArray = get_editor_interface().get_selected_paths()
	for p in paths:
		var gp: String = ProjectSettings.globalize_path(p)
		if DirAccess.dir_exists_absolute(gp) and not FileAccess.file_exists(gp):
			pop.add_separator()
			pop.add_item("📁 Publish Folder to RetroBlox Toolbox...", RBX_FS_MENU_ID)
			break


func _on_fs_popup_id_pressed(id: int) -> void:
	if id == RBX_FS_MENU_ID:
		if get_editor_interface() == null:
			return
		var paths: PackedStringArray = get_editor_interface().get_selected_paths()
		for p in paths:
			var gp: String = ProjectSettings.globalize_path(p)
			if DirAccess.dir_exists_absolute(gp) and not FileAccess.file_exists(gp):
				_on_publish_fs_folder_path(p)
				return


func _on_create_or_group_folder() -> void:
	if get_editor_interface() == null:
		return
	var scene_root: Node = get_tree().edited_scene_root
	if scene_root == null:
		return
	var sel: EditorSelection = get_editor_interface().get_selection()
	var selected_nodes: Array[Node] = sel.get_selected_nodes() if sel != null else []

	var folder: Node3D = Node3D.new()
	folder.name = "Folder"
	folder.set_meta("retroblox_folder", true)

	if selected_nodes.is_empty():
		var parent: Node = scene_root.get_node_or_null("World")
		if parent == null:
			parent = scene_root
		parent.add_child(folder, true)
		folder.owner = scene_root
	else:
		var first_node: Node = selected_nodes[0]
		var target_parent: Node = first_node.get_parent()
		if target_parent == null:
			target_parent = scene_root
		target_parent.add_child(folder, true)
		folder.owner = scene_root

		for node in selected_nodes:
			if node != scene_root and is_instance_valid(node) and node.get_parent() != null:
				node.owner = null
				node.reparent(folder, true)
				node.owner = scene_root

	if sel != null:
		sel.clear()
		sel.add_node(folder)


func _get_spawn_pos() -> Vector3:
	return _get_camera_look_spawn_world_pos(0.5)


func _on_interactive_pad_selected(pad_id: int) -> void:
	var scene_root: Node = get_tree().edited_scene_root
	if scene_root == null:
		return
	if pad_id == 6:
		var gp_ps: PackedScene = load("res://toolbox/builtin/gamepass_vip_pad.tscn") as PackedScene
		if gp_ps != null:
			var gp_inst: Node3D = gp_ps.instantiate() as Node3D
			var gp_parent: Node = _get_selected_or_world_parent(scene_root)
			gp_parent.add_child(gp_inst, true)
			gp_inst.global_position = _get_camera_look_spawn_world_pos(0.3)
			_set_owner_recursive_safe(gp_inst, scene_root)
			var sel0: EditorSelection = get_editor_interface().get_selection()
			if sel0 != null:
				sel0.clear()
				sel0.add_node(gp_inst)
		return
	var pad_scr: Script = load(INTERACTIVE_PAD_PATH) as Script
	if pad_scr == null:
		return
	var pad: StaticBody3D = StaticBody3D.new()
	var names: Array[String] = ["JumpPad", "SpeedPad", "LavaPad", "IcePad", "CheckpointPad", "HealPad"]
	pad.name = names[clampi(pad_id, 0, names.size() - 1)]
	pad.set_script(pad_scr)
	pad.set("pad_type", pad_id)
	var parent: Node = _get_selected_or_world_parent(scene_root)
	var spawn_pos: Vector3 = _get_camera_look_spawn_world_pos(0.25)
	parent.add_child(pad, true)
	pad.global_position = spawn_pos
	pad.owner = scene_root
	var sel: EditorSelection = get_editor_interface().get_selection()
	if sel != null:
		sel.clear()
		sel.add_node(pad)


func _on_open_player_settings() -> void:
	if _settings_dialog != null:
		if _settings_dialog.has_method("_load_values"):
			_settings_dialog.call("_load_values")
		_settings_dialog.popup_centered()


func _on_open_hider_dialog() -> void:
	if _hider_dialog != null:
		if _hider_dialog.has_method("refresh_node_list"):
			_hider_dialog.call("refresh_node_list")
		_hider_dialog.popup_centered()


func _on_toggle_snap_pressed() -> void:
	_snap_enabled = not _snap_enabled
	if _snap_toggle_btn != null:
		_snap_toggle_btn.text = "Studs:ON" if _snap_enabled else "Studs:OFF"


# ============================================================================
# UNLINK DATA (BUTTON + AUTO-UNLINK ON SELECTION)
# ============================================================================

func _on_unlink_selected_pressed() -> void:
	var sel: EditorSelection = get_editor_interface().get_selection()
	if sel == null:
		return
	for node in sel.get_selected_nodes():
		_unlink_node_resources_recursive(node)


func _unlink_single_part(node: Node) -> void:
	if node == null or not is_instance_valid(node):
		return
	for ch in node.get_children():
		if ch is MeshInstance3D:
			var mi: MeshInstance3D = ch as MeshInstance3D
			if mi.mesh != null and not bool(mi.get_meta("_rbx_unlinked", false)):
				mi.mesh = mi.mesh.duplicate(true)
				mi.mesh.resource_local_to_scene = true
				if mi.material_override != null:
					mi.material_override = mi.material_override.duplicate(true)
					mi.material_override.resource_local_to_scene = true
				mi.set_meta("_rbx_unlinked", true)
		elif ch is CollisionShape3D:
			var cs: CollisionShape3D = ch as CollisionShape3D
			if cs.shape != null and not bool(cs.get_meta("_rbx_unlinked", false)):
				cs.shape = cs.shape.duplicate(true)
				cs.shape.resource_local_to_scene = true
				cs.set_meta("_rbx_unlinked", true)


func _unlink_node_resources_recursive(node: Node) -> void:
	if node == null or not is_instance_valid(node):
		return
	if node is MeshInstance3D:
		var mi: MeshInstance3D = node as MeshInstance3D
		if mi.mesh != null:
			mi.mesh = mi.mesh.duplicate(true)
			mi.mesh.resource_local_to_scene = true
		if mi.material_override != null:
			mi.material_override = mi.material_override.duplicate(true)
			mi.material_override.resource_local_to_scene = true
		if mi.mesh != null:
			for s in range(mi.mesh.get_surface_count()):
				var smat: Material = mi.get_surface_override_material(s)
				if smat != null:
					var dup_mat: Material = smat.duplicate(true) as Material
					dup_mat.resource_local_to_scene = true
					mi.set_surface_override_material(s, dup_mat)
		mi.set_meta("_rbx_unlinked", true)
	elif node is CollisionShape3D:
		var cs: CollisionShape3D = node as CollisionShape3D
		if cs.shape != null:
			cs.shape = cs.shape.duplicate(true)
			cs.shape.resource_local_to_scene = true
		cs.set_meta("_rbx_unlinked", true)
	for ch in node.get_children():
		_unlink_node_resources_recursive(ch)


# ============================================================================
# SPAWN INSIDE SELECTED NODE & AT 3D CAMERA LOOK POSITION
# + KEEP COLLAPSED SCENE TREE NODES COLLAPSED
# ============================================================================

func _get_selected_or_world_parent(root: Node) -> Node:
	var sel: EditorSelection = get_editor_interface().get_selection()
	if sel != null:
		var nodes: Array[Node] = sel.get_selected_nodes()
		if not nodes.is_empty():
			var chosen: Node = nodes[0]
			if chosen != null and is_instance_valid(chosen) and (chosen == root or root.is_ancestor_of(chosen)):
				return chosen
	var world: Node = root.get_node_or_null("World")
	if world != null:
		return world
	return root


func _get_camera_look_spawn_world_pos(part_half_height: float) -> Vector3:
	var vp: SubViewport = get_editor_interface().get_editor_viewport_3d(0)
	if vp != null:
		var cam: Camera3D = vp.get_camera_3d()
		if cam != null:
			var from: Vector3 = cam.global_position
			var forward: Vector3 = -cam.global_transform.basis.z.normalized()
			var to: Vector3 = from + forward * 65.0
			var world_3d: World3D = vp.find_world_3d()
			if world_3d != null and world_3d.direct_space_state != null:
				var q: PhysicsRayQueryParameters3D = PhysicsRayQueryParameters3D.create(from, to)
				var hit: Dictionary = world_3d.direct_space_state.intersect_ray(q)
				if not hit.is_empty():
					var hp: Vector3 = hit["position"]
					var hn: Vector3 = hit.get("normal", Vector3.UP)
					var pos: Vector3 = hp + hn * part_half_height
					return _snap_vec3(pos)
			var air_pos: Vector3 = from + forward * 14.0
			return _snap_vec3(air_pos)
	return Vector3(0.0, part_half_height + 2.0, 0.0)


func _snap_vec3(v: Vector3) -> Vector3:
	if not _snap_enabled or _move_snap_studs <= 0.0:
		return v
	return Vector3(
		snappedf(v.x, _move_snap_studs),
		snappedf(v.y, _move_snap_studs),
		snappedf(v.z, _move_snap_studs)
	)


func _find_scene_tree_control(node: Node) -> Tree:
	if node is Tree:
		var p: Node = node.get_parent()
		if p != null and ("Scene" in p.name or "SceneTree" in p.get_class()):
			return node as Tree
	for ch in node.get_children():
		var found: Tree = _find_scene_tree_control(ch)
		if found != null:
			return found
	return null


func _snapshot_collapsed_items() -> Dictionary:
	var map: Dictionary = {}
	if _scene_tree_control == null or not is_instance_valid(_scene_tree_control):
		_scene_tree_control = _find_scene_tree_control(get_editor_interface().get_base_control())
	if _scene_tree_control == null:
		return map
	var root_item: TreeItem = _scene_tree_control.get_root()
	if root_item != null:
		_collect_collapsed_recursive(root_item, "", map)
	return map


func _collect_collapsed_recursive(item: TreeItem, path_prefix: String, map: Dictionary) -> void:
	var cur_path: String = path_prefix + "/" + item.get_text(0)
	if item.collapsed:
		map[cur_path] = true
	var child: TreeItem = item.get_first_child()
	while child != null:
		_collect_collapsed_recursive(child, cur_path, map)
		child = child.get_next()


func _restore_collapsed_items(map: Dictionary) -> void:
	if map.is_empty() or _scene_tree_control == null or not is_instance_valid(_scene_tree_control):
		return
	var root_item: TreeItem = _scene_tree_control.get_root()
	if root_item != null:
		_apply_collapsed_recursive(root_item, "", map)


func _apply_collapsed_recursive(item: TreeItem, path_prefix: String, map: Dictionary) -> void:
	var cur_path: String = path_prefix + "/" + item.get_text(0)
	if map.has(cur_path):
		item.collapsed = true
	var child: TreeItem = item.get_first_child()
	while child != null:
		_apply_collapsed_recursive(child, cur_path, map)
		child = child.get_next()


func _attach_spawner_editor_preview(spawner: StaticBody3D, root: Node, item_id: int, spawner_script: Script) -> void:
	var meta: Dictionary = spawner_script.call("get_type_meta", item_id)
	var col_color: Color = meta.get("color", Color.WHITE)
	var mesh_node: MeshInstance3D = MeshInstance3D.new()
	mesh_node.name = "MeshInstance3D"
	var bmesh: BoxMesh = BoxMesh.new()
	bmesh.size = Vector3(3.6, 0.5, 3.6)
	mesh_node.mesh = bmesh
	var smat: ShaderMaterial = _make_default_stud_material()
	smat.set_shader_parameter("albedo", col_color.darkened(0.15))
	mesh_node.material_override = smat
	spawner.add_child(mesh_node)
	mesh_node.owner = root


func _on_item_spawner_selected(item_id: int) -> void:
	var root: Node = get_tree().edited_scene_root
	if root == null:
		return
	var spawner_script: Script = load(ITEM_SPAWNER_PATH) as Script
	if spawner_script == null:
		return
	if item_id == 99:
		_spawn_all_starter_gears_in_editor(root, spawner_script)
		return
	var collapsed_state: Dictionary = _snapshot_collapsed_items()
	var target_parent: Node = _get_selected_or_world_parent(root)
	var spawner: StaticBody3D = spawner_script.new() as StaticBody3D
	var meta: Dictionary = spawner_script.call("get_type_meta", item_id)
	spawner.name = String(meta.get("name", "Item")).replace(" ", "") + "Spawner"
	spawner.set("item_type", item_id)
	target_parent.add_child(spawner)
	spawner.owner = root
	_attach_spawner_editor_preview(spawner, root, item_id, spawner_script)
	spawner.global_position = _get_camera_look_spawn_world_pos(0.3)
	_unlink_node_resources_recursive(spawner)
	call_deferred("_restore_collapsed_items", collapsed_state)


func _spawn_all_starter_gears_in_editor(root: Node, spawner_script: Script) -> void:
	var world: Node = root.get_node_or_null("World")
	var parent_node: Node = world if world != null else root
	var holder: Node3D = parent_node.get_node_or_null("ItemSpawners") as Node3D
	if holder == null:
		holder = Node3D.new()
		holder.name = "ItemSpawners"
		parent_node.add_child(holder)
		holder.owner = root
	for i in range(1, 21):
		var meta: Dictionary = spawner_script.call("get_type_meta", i)
		var s_name: String = String(meta.get("name", "Item")).replace(" ", "") + "Spawner"
		if holder.get_node_or_null(s_name) != null:
			continue
		var sp: StaticBody3D = spawner_script.new() as StaticBody3D
		sp.name = s_name
		sp.set("item_type", i)
		sp.position = Vector3(-28.0 + float(i - 1) * 4.0, 0.25, -11.0)
		holder.add_child(sp)
		sp.owner = root
		_attach_spawner_editor_preview(sp, root, i, spawner_script)


func _make_default_stud_material() -> ShaderMaterial:
	var mat: ShaderMaterial = ShaderMaterial.new()
	mat.resource_local_to_scene = true
	var sh: Shader = load(STUD_SHADER_PATH) as Shader
	var st: Texture2D = load(STUD_TEX_PATH) as Texture2D
	var sn: Texture2D = load(STUD_NORMAL_PATH) as Texture2D
	mat.shader = sh
	mat.set_shader_parameter("albedo", Color("7f8c8d"))
	if st != null:
		mat.set_shader_parameter("stud_tex", st)
	if sn != null:
		mat.set_shader_parameter("stud_normal_tex", sn)
	mat.set_shader_parameter("stud_density", 1.0)
	mat.set_shader_parameter("normal_depth", 1.2)
	mat.set_shader_parameter("roughness_val", 0.4)
	mat.set_shader_parameter("specular_val", 0.5)
	mat.set_shader_parameter("stud_full", false)
	mat.set_shader_parameter("stud_top", true)
	mat.set_shader_parameter("stud_bottom", false)
	mat.set_shader_parameter("stud_left", false)
	mat.set_shader_parameter("stud_right", false)
	mat.set_shader_parameter("stud_front", false)
	mat.set_shader_parameter("stud_back", false)
	return mat


func _on_part_selected(id: int) -> void:
	var root: Node = get_tree().edited_scene_root
	if root == null:
		printerr("RetroBlox Studio: Open a 3D scene before inserting parts.")
		return

	var collapsed_state: Dictionary = _snapshot_collapsed_items()
	var target_parent: Node = _get_selected_or_world_parent(root)

	var part: StaticBody3D = StaticBody3D.new()
	var mesh_inst: MeshInstance3D = MeshInstance3D.new()
	mesh_inst.name = "MeshInstance3D"
	var col_shape: CollisionShape3D = CollisionShape3D.new()
	col_shape.name = "CollisionShape3D"

	var part_size: Vector3 = Vector3(4.0, 1.2, 2.0)
	var shape_box: BoxShape3D = BoxShape3D.new()
	shape_box.resource_local_to_scene = true
	var box_mesh: BoxMesh = BoxMesh.new()
	box_mesh.resource_local_to_scene = true

	if id == 0:
		part.name = "Part"
		part_size = Vector3(4.0, 1.2, 2.0)
		box_mesh.size = part_size
		shape_box.size = part_size
		mesh_inst.mesh = box_mesh
		col_shape.shape = shape_box
	elif id == 1:
		part.name = "Brick"
		part_size = Vector3(4.0, 2.0, 2.0)
		box_mesh.size = part_size
		shape_box.size = part_size
		mesh_inst.mesh = box_mesh
		col_shape.shape = shape_box
	elif id == 2:
		part.name = "Plate"
		part_size = Vector3(4.0, 0.4, 4.0)
		box_mesh.size = part_size
		shape_box.size = part_size
		mesh_inst.mesh = box_mesh
		col_shape.shape = shape_box
	elif id == 3:
		part.name = "Cylinder"
		part_size = Vector3(4.0, 2.0, 4.0)
		var cyl_mesh: CylinderMesh = CylinderMesh.new()
		cyl_mesh.resource_local_to_scene = true
		cyl_mesh.top_radius = 2.0
		cyl_mesh.bottom_radius = 2.0
		cyl_mesh.height = 2.0
		var cyl_shape: CylinderShape3D = CylinderShape3D.new()
		cyl_shape.resource_local_to_scene = true
		cyl_shape.radius = 2.0
		cyl_shape.height = 2.0
		mesh_inst.mesh = cyl_mesh
		col_shape.shape = cyl_shape
	elif id == 4:
		part.name = "Sphere"
		part_size = Vector3(4.0, 4.0, 4.0)
		var sph_mesh: SphereMesh = SphereMesh.new()
		sph_mesh.resource_local_to_scene = true
		sph_mesh.radius = 2.0
		sph_mesh.height = 4.0
		var sph_shape: SphereShape3D = SphereShape3D.new()
		sph_shape.resource_local_to_scene = true
		sph_shape.radius = 2.0
		mesh_inst.mesh = sph_mesh
		col_shape.shape = sph_shape
	elif id == 5:
		part.name = "Wedge"
		part_size = Vector3(4.0, 2.0, 4.0)
		var pwedge: PrismMesh = PrismMesh.new()
		pwedge.resource_local_to_scene = true
		pwedge.size = part_size
		pwedge.left_to_right = 0.0
		shape_box.size = part_size
		mesh_inst.mesh = pwedge
		col_shape.shape = shape_box
	elif id == 6:
		part.name = "ClimbLadder"
		part_size = Vector3(3.0, 20.0, 0.8)
		box_mesh.size = part_size
		shape_box.size = part_size
		mesh_inst.mesh = box_mesh
		col_shape.shape = shape_box
		part.add_to_group("ladder")
		part.add_to_group("climb")
		part.collision_layer = 17
	elif id == 7:
		part.name = "SmallBrick"
		part_size = Vector3(2.0, 1.0, 1.0)
		box_mesh.size = part_size
		shape_box.size = part_size
		mesh_inst.mesh = box_mesh
		col_shape.shape = shape_box
	elif id == 8:
		part.name = "SmallSphere"
		part_size = Vector3(2.0, 2.0, 2.0)
		var sph_mesh2: SphereMesh = SphereMesh.new()
		sph_mesh2.resource_local_to_scene = true
		sph_mesh2.radius = 1.0
		sph_mesh2.height = 2.0
		var sph_shape2: SphereShape3D = SphereShape3D.new()
		sph_shape2.resource_local_to_scene = true
		sph_shape2.radius = 1.0
		mesh_inst.mesh = sph_mesh2
		col_shape.shape = sph_shape2
	elif id == 9:
		part.name = "Triangle"
		part_size = Vector3(4.0, 2.0, 2.0)
		var ptri: PrismMesh = PrismMesh.new()
		ptri.resource_local_to_scene = true
		ptri.size = part_size
		ptri.left_to_right = 0.5
		mesh_inst.mesh = ptri
		var conv := ConvexPolygonShape3D.new()
		conv.points = PackedVector3Array([
			Vector3(-2.0, -1.0, -1.0), Vector3(2.0, -1.0, -1.0),
			Vector3(-2.0, -1.0, 1.0), Vector3(2.0, -1.0, 1.0),
			Vector3(0.0, 1.0, -1.0), Vector3(0.0, 1.0, 1.0)
		])
		col_shape.shape = conv
	elif id == 10:
		# Hollow Circle (Pipe / Ring)
		return _spawn_csg_hollow_circle(root, target_parent, collapsed_state)
	elif id == 11:
		# Hollow Cube (Room Frame)
		return _spawn_csg_hollow_cube(root, target_parent, collapsed_state)
	elif id == 12:
		# Hollow Triangle
		return _spawn_csg_hollow_triangle(root, target_parent, collapsed_state)
	elif id == 20:
		# CSG Union
		return _spawn_csg_union(root, target_parent, collapsed_state)
	elif id == 21:
		# CSG Subtract
		return _spawn_csg_subtract(root, target_parent, collapsed_state)

	mesh_inst.material_override = _make_default_stud_material()

	# Use a clean standalone MeshInstance3D named "Part" with C++ auto_collider enabled (no StaticBody3D clutter!)
	if id != 6:
		mesh_inst.name = "Part" if id == 0 else part.name
		if "auto_collider" in mesh_inst:
			mesh_inst.set("auto_collider", true)
		part.free()
		col_shape.free()
		target_parent.add_child(mesh_inst, true)
		mesh_inst.owner = root
		mesh_inst.global_position = _get_camera_look_spawn_world_pos(part_size.y * 0.5)
		_select_single_node(mesh_inst)
		call_deferred("_restore_collapsed_items", collapsed_state)
		return

	part.add_child(mesh_inst)
	part.add_child(col_shape)
	target_parent.add_child(part)

	part.owner = root
	mesh_inst.owner = root
	col_shape.owner = root

	part.global_position = _get_camera_look_spawn_world_pos(part_size.y * 0.5)
	_unlink_node_resources_recursive(part)

	call_deferred("_restore_collapsed_items", collapsed_state)


func _spawn_csg_hollow_circle(root: Node, target_parent: Node, collapsed_state: Dictionary) -> void:
	var csg := CSGCombiner3D.new()
	csg.name = "HollowCircle"
	csg.use_collision = true
	var outer := CSGCylinder3D.new()
	outer.name = "OuterCylinder"
	outer.radius = 3.0
	outer.height = 2.0
	outer.sides = 24
	outer.material = _make_default_stud_material()
	var inner := CSGCylinder3D.new()
	inner.name = "InnerCutout"
	inner.operation = CSGShape3D.OPERATION_SUBTRACTION
	inner.radius = 2.2
	inner.height = 2.4
	inner.sides = 24
	csg.add_child(outer)
	csg.add_child(inner)
	target_parent.add_child(csg, true)
	csg.owner = root
	outer.owner = root
	inner.owner = root
	csg.global_position = _get_camera_look_spawn_world_pos(1.0)
	_select_single_node(csg)
	call_deferred("_restore_collapsed_items", collapsed_state)


func _spawn_csg_hollow_cube(root: Node, target_parent: Node, collapsed_state: Dictionary) -> void:
	var csg := CSGCombiner3D.new()
	csg.name = "HollowCube"
	csg.use_collision = true
	var outer := CSGBox3D.new()
	outer.name = "OuterBox"
	outer.size = Vector3(6.0, 6.0, 6.0)
	outer.material = _make_default_stud_material()
	var inner := CSGBox3D.new()
	inner.name = "InnerCutout"
	inner.operation = CSGShape3D.OPERATION_SUBTRACTION
	inner.size = Vector3(5.0, 5.0, 5.0)
	csg.add_child(outer)
	csg.add_child(inner)
	target_parent.add_child(csg, true)
	csg.owner = root
	outer.owner = root
	inner.owner = root
	csg.global_position = _get_camera_look_spawn_world_pos(3.0)
	_select_single_node(csg)
	call_deferred("_restore_collapsed_items", collapsed_state)


func _spawn_csg_hollow_triangle(root: Node, target_parent: Node, collapsed_state: Dictionary) -> void:
	var csg := CSGCombiner3D.new()
	csg.name = "HollowTriangle"
	csg.use_collision = true
	var outer := CSGMesh3D.new()
	outer.name = "OuterPrism"
	var om := PrismMesh.new()
	om.size = Vector3(6.0, 4.0, 4.0)
	outer.mesh = om
	outer.material = _make_default_stud_material()
	var inner := CSGMesh3D.new()
	inner.name = "InnerCutout"
	inner.operation = CSGShape3D.OPERATION_SUBTRACTION
	var im := PrismMesh.new()
	im.size = Vector3(4.5, 3.2, 4.6)
	inner.mesh = im
	inner.position = Vector3(0.0, -0.35, 0.0)
	csg.add_child(outer)
	csg.add_child(inner)
	target_parent.add_child(csg, true)
	csg.owner = root
	outer.owner = root
	inner.owner = root
	csg.global_position = _get_camera_look_spawn_world_pos(2.0)
	_select_single_node(csg)
	call_deferred("_restore_collapsed_items", collapsed_state)


func _spawn_csg_union(root: Node, target_parent: Node, collapsed_state: Dictionary) -> void:
	_perform_csg_boolean(root, target_parent, collapsed_state, false)


func _spawn_csg_subtract(root: Node, target_parent: Node, collapsed_state: Dictionary) -> void:
	_perform_csg_boolean(root, target_parent, collapsed_state, true)


func _perform_csg_boolean(root: Node, target_parent: Node, collapsed_state: Dictionary, is_subtract: bool) -> void:
	var sel: EditorSelection = get_editor_interface().get_selection()
	var selected: Array[Node] = sel.get_selected_nodes() if sel != null else []
	var valid_nodes: Array[Node3D] = []
	for n in selected:
		if n is Node3D and n != root and is_instance_valid(n):
			valid_nodes.append(n as Node3D)

	var csg := CSGCombiner3D.new()
	csg.name = "CSGSubtract" if is_subtract else "CSGUnion"
	csg.use_collision = true
	target_parent.add_child(csg, true)
	csg.owner = root

	if valid_nodes.size() >= 2:
		csg.global_position = valid_nodes[0].global_position
		for i in range(valid_nodes.size()):
			var src: Node3D = valid_nodes[i]
			var child_csg: CSGShape3D = _node_to_csg_shape(src)
			if child_csg != null:
				child_csg.operation = CSGShape3D.OPERATION_SUBTRACTION if (is_subtract and i > 0) else CSGShape3D.OPERATION_UNION
				var xform: Transform3D = src.global_transform
				csg.add_child(child_csg, true)
				child_csg.owner = root
				child_csg.global_transform = xform
				src.queue_free()
	else:
		csg.global_position = _get_camera_look_spawn_world_pos(2.0)
		var a := CSGBox3D.new()
		a.name = "BaseBox"
		a.size = Vector3(4.0, 4.0, 4.0)
		a.material = _make_default_stud_material()
		var b := CSGBox3D.new()
		b.name = "OpBox"
		b.size = Vector3(2.5, 2.5, 5.0) if is_subtract else Vector3(4.0, 2.0, 4.0)
		b.position = Vector3(0.0, 0.5, 0.0) if is_subtract else Vector3(2.0, 1.0, 0.0)
		b.operation = CSGShape3D.OPERATION_SUBTRACTION if is_subtract else CSGShape3D.OPERATION_UNION
		b.material = _make_default_stud_material()
		csg.add_child(a)
		csg.add_child(b)
		a.owner = root
		b.owner = root

	_select_single_node(csg)
	call_deferred("_restore_collapsed_items", collapsed_state)


func _node_to_csg_shape(node: Node3D) -> CSGShape3D:
	var mi: MeshInstance3D = node as MeshInstance3D
	if mi == null:
		mi = node.get_node_or_null("MeshInstance3D") as MeshInstance3D
	if mi != null and mi.mesh != null:
		if mi.mesh is BoxMesh:
			var b := CSGBox3D.new()
			b.size = (mi.mesh as BoxMesh).size
			b.material = mi.material_override
			return b
		elif mi.mesh is CylinderMesh:
			var cm := mi.mesh as CylinderMesh
			var c := CSGCylinder3D.new()
			c.radius = cm.top_radius
			c.height = cm.height
			c.sides = cm.radial_segments
			c.material = mi.material_override
			return c
		elif mi.mesh is SphereMesh:
			var sm := mi.mesh as SphereMesh
			var s := CSGSphere3D.new()
			s.radius = sm.radius
			s.material = mi.material_override
			return s
		else:
			var gm := CSGMesh3D.new()
			gm.mesh = mi.mesh.duplicate()
			gm.material = mi.material_override
			return gm
	var fallback := CSGBox3D.new()
	fallback.size = Vector3(4.0, 2.0, 4.0)
	fallback.material = _make_default_stud_material()
	return fallback


func _select_single_node(node: Node) -> void:
	var sel: EditorSelection = get_editor_interface().get_selection()
	if sel != null:
		sel.clear()
		sel.add_node(node)


# ============================================================================
# HIERARCHY-ONLY NODE HIDER / UNHIDER API
# Hides nodes ONLY in the Scene Tree Hierarchy panel — NEVER in the 3D game!
# ============================================================================

func get_manageable_workspace_nodes() -> Array[Node]:
	var list: Array[Node] = []
	var root: Node = get_tree().edited_scene_root
	if root == null:
		return list
	var world: Node = root.get_node_or_null("World")
	var scan_root: Node = world if world != null else root
	for ch in scan_root.get_children():
		if ch.name in ["HUD", "LocalPlayer", "CameraRig", "WorldEnvironment", "Sun", "SkyFillLight", "BounceFillLight"]:
			continue
		list.append(ch)
	return list


func set_node_hidden_in_workspace(node: Node, hide_flag: bool) -> void:
	var root: Node = get_tree().edited_scene_root
	if root == null or node == null or not is_instance_valid(node) or node == root:
		return
	node.set_meta("_rbx_hidden_in_workspace", hide_flag)
	if node is Node3D:
		(node as Node3D).visible = true
	_sync_hierarchy_tree_visibility()


func _sync_hierarchy_tree_visibility() -> void:
	var root: Node = get_tree().edited_scene_root
	if root == null:
		return
	if _scene_tree_control == null or not is_instance_valid(_scene_tree_control):
		_scene_tree_control = _find_scene_tree_control(get_editor_interface().get_base_control())
	if _scene_tree_control == null:
		return
	var root_item: TreeItem = _scene_tree_control.get_root()
	if root_item != null:
		_sync_tree_item_recursive(root, root_item)


func _sync_tree_item_recursive(scene_root: Node, item: TreeItem) -> void:
	var meta_val: Variant = item.get_metadata(0)
	var matched_node: Node = null
	if meta_val is NodePath:
		matched_node = scene_root.get_node_or_null(meta_val as NodePath)
	if matched_node != null and is_instance_valid(matched_node) and matched_node != scene_root:
		var should_hide: bool = bool(matched_node.get_meta("_rbx_hidden_in_workspace", false))
		if item.visible == should_hide:
			item.visible = not should_hide
	var child: TreeItem = item.get_first_child()
	while child != null:
		_sync_tree_item_recursive(scene_root, child)
		child = child.get_next()


func hide_selected_workspace_nodes() -> void:
	var sel: EditorSelection = get_editor_interface().get_selection()
	if sel == null:
		return
	var chosen: Array[Node] = sel.get_selected_nodes().duplicate()
	sel.clear()
	for n in chosen:
		set_node_hidden_in_workspace(n, true)


func set_all_workspace_nodes_hidden(hide_flag: bool) -> void:
	var sel: EditorSelection = get_editor_interface().get_selection()
	if sel != null and hide_flag:
		sel.clear()
	for n in get_manageable_workspace_nodes():
		set_node_hidden_in_workspace(n, hide_flag)


# ============================================================================
# SURFACE STUDS CONFIGURATION (TOP, BOTTOM, LEFT, RIGHT, FULL)
# ============================================================================

func _on_surface_studs_selected(id: int) -> void:
	var sel: EditorSelection = get_editor_interface().get_selection()
	if sel == null:
		return
	var nodes: Array[Node] = sel.get_selected_nodes()
	if nodes.is_empty():
		printerr("RetroBlox Studio: Select one or more parts to change surface studs.")
		return
	for node in nodes:
		_apply_surface_studs_recursive(node, id)


func _apply_surface_studs_recursive(node: Node, id: int) -> void:
	if node == null or not is_instance_valid(node):
		return
	if node is MeshInstance3D:
		var mi: MeshInstance3D = node as MeshInstance3D
		var mat: Material = mi.material_override
		if mat == null or not (mat is ShaderMaterial):
			var old_col: Color = Color("7f8c8d")
			if mat is StandardMaterial3D:
				old_col = (mat as StandardMaterial3D).albedo_color
			var new_smat: ShaderMaterial = _make_default_stud_material()
			new_smat.set_shader_parameter("albedo", old_col)
			mi.material_override = new_smat
			mat = new_smat
		var smat: ShaderMaterial = mat as ShaderMaterial
		if smat != null:
			smat.resource_local_to_scene = true
			if id == 0:
				var cur_full: bool = bool(smat.get_shader_parameter("stud_full"))
				smat.set_shader_parameter("stud_full", not cur_full)
			elif id == 1:
				var raw_top: Variant = smat.get_shader_parameter("stud_top")
				var cur_top: bool = bool(raw_top) if raw_top != null else true
				smat.set_shader_parameter("stud_top", not cur_top)
			elif id == 2:
				var cur_bot: bool = bool(smat.get_shader_parameter("stud_bottom"))
				smat.set_shader_parameter("stud_bottom", not cur_bot)
			elif id == 3:
				var cur_left: bool = bool(smat.get_shader_parameter("stud_left"))
				smat.set_shader_parameter("stud_left", not cur_left)
			elif id == 4:
				var cur_right: bool = bool(smat.get_shader_parameter("stud_right"))
				smat.set_shader_parameter("stud_right", not cur_right)
			elif id == 5:
				var cur_front: bool = bool(smat.get_shader_parameter("stud_front"))
				smat.set_shader_parameter("stud_front", not cur_front)
				smat.set_shader_parameter("stud_back", not cur_front)
			elif id == 6:
				smat.set_shader_parameter("stud_full", false)
				smat.set_shader_parameter("stud_top", false)
				smat.set_shader_parameter("stud_bottom", false)
				smat.set_shader_parameter("stud_left", false)
				smat.set_shader_parameter("stud_right", false)
				smat.set_shader_parameter("stud_front", false)
				smat.set_shader_parameter("stud_back", false)
			elif id == 7:
				smat.set_shader_parameter("stud_full", false)
				smat.set_shader_parameter("stud_top", true)
				smat.set_shader_parameter("stud_bottom", false)
				smat.set_shader_parameter("stud_left", false)
				smat.set_shader_parameter("stud_right", false)
				smat.set_shader_parameter("stud_front", false)
				smat.set_shader_parameter("stud_back", false)
	for ch in node.get_children():
		_apply_surface_studs_recursive(ch, id)


func _set_owner_recursive_safe(node: Node, new_owner: Node) -> void:
	if node != new_owner:
		node.owner = new_owner
	for ch in node.get_children():
		_set_owner_recursive_safe(ch, new_owner)



func _on_toggle_builder_panel() -> void:
	if _builder_panel == null:
		var base_ctrl: Control = get_editor_interface().get_base_control()
		if ResourceLoader.exists(BUILDER_DOCK_PATH):
			var bd_scr: Script = load(BUILDER_DOCK_PATH) as Script
			if bd_scr != null:
				_builder_panel = bd_scr.new() as Control
				_builder_panel.set("plugin", self)
				base_ctrl.add_child(_builder_panel)
				_builder_panel.position = Vector2(base_ctrl.size.x - 390, 80)
	if _builder_panel != null:
		if _builder_panel.visible:
			_builder_panel.hide()
			if _builder_btn != null:
				_builder_btn.button_pressed = false
		else:
			_builder_panel.show()
			if _builder_btn != null:
				_builder_btn.button_pressed = true


func _on_open_custom_nodes() -> void:
	if _custom_nodes_dialog == null:
		var base_ctrl: Control = get_editor_interface().get_base_control()
		if ResourceLoader.exists(CUSTOM_NODES_DIALOG_PATH):
			var cnd_scr: Script = load(CUSTOM_NODES_DIALOG_PATH) as Script
			if cnd_scr != null:
				_custom_nodes_dialog = cnd_scr.new() as AcceptDialog
				_custom_nodes_dialog.set("plugin", self)
				base_ctrl.add_child(_custom_nodes_dialog)
	if _custom_nodes_dialog != null:
		_custom_nodes_dialog.popup_centered_ratio(0.7)


func _on_generate_scene_occluders() -> void:
	if _scalability != null and _scalability.has_method("generate_scene_occluders"):
		_scalability.call("generate_scene_occluders")
	elif ResourceLoader.exists(SCALABILITY_SCRIPT_PATH):
		var sc_scr: Script = load(SCALABILITY_SCRIPT_PATH) as Script
		if sc_scr != null:
			var sc = sc_scr.new()
			sc.call("setup", self)
			sc.call("generate_scene_occluders")


func _on_perf_menu_selected(id: int) -> void:
	if _scalability != null and _scalability.has_method("apply_perf_setting"):
		_scalability.call("apply_perf_setting", id)
	elif ResourceLoader.exists(SCALABILITY_SCRIPT_PATH):
		var sc_scr: Script = load(SCALABILITY_SCRIPT_PATH) as Script
		if sc_scr != null:
			var sc = sc_scr.new()
			sc.call("setup", self)
			sc.call("apply_perf_setting", id)


func _unhandled_key_input(event: InputEvent) -> void:
	if event is InputEventKey and event.pressed and not event.echo and not event.ctrl_pressed and not event.alt_pressed and not event.meta_pressed:
		var base_ctrl: Control = get_editor_interface().get_base_control()
		var focus = base_ctrl.get_viewport().gui_get_focus_owner() if base_ctrl != null else null
		if focus is LineEdit or focus is TextEdit or focus is CodeEdit:
			return
		match event.keycode:
			KEY_B:
				_on_toggle_builder_panel()
			KEY_1:
				_activate_transform_tool("Move Mode")
			KEY_2:
				_activate_transform_tool("Rotate Mode")
			KEY_3:
				_activate_transform_tool("Scale Mode")
			KEY_4:
				_activate_transform_tool("Select Mode")


func _on_import_rbxm_anim() -> void:
	var fd = FileDialog.new()
	fd.file_mode = FileDialog.FILE_MODE_OPEN_FILE
	fd.access = FileDialog.ACCESS_FILESYSTEM
	fd.filters = PackedStringArray(["*.rbxm, *.rbxmx ; Roblox Model / Animation"])
	fd.title = "Import Roblox Animation (.rbxm / .rbxmx)"
	fd.file_selected.connect(func(path: String):
		var imp_scr = load("res://scripts/utils/rbxm_anim_importer.gd")
		if imp_scr != null:
			var res = imp_scr.import_animation_file(path)
			if res != null:
				var save_path := path.get_basename() + ".tres"
				ResourceSaver.save(res, save_path)
				print("[RetroBlox] Successfully imported animation to: ", save_path)
				if Engine.is_editor_hint():
					get_editor_interface().get_resource_filesystem().scan()
		fd.queue_free()
	)
	fd.canceled.connect(func(): fd.queue_free())
	var base_ctrl: Control = get_editor_interface().get_base_control()
	if base_ctrl != null:
		base_ctrl.add_child(fd)
		fd.popup_centered_ratio(0.6)

