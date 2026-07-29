/*
MOVIN -> Notch JavaScript mocap receiver.

Unity sends two OSC Text messages for this script:

    /MOVIN/Notch/Skeleton
    {"id":"Character","f":0,"bones":["Root","Hips",...]}

    /MOVIN/Notch/Frame
    {"id":"Character","f":0,"values":[[0,tx,ty,tz,ex,ey,ez],...]}

Each frame tuple is 7 elements: bone index, local position xyz in metres, and
local rotation as euler RADIANS. The euler slots map to Rotation Pitch, Heading
and Bank in that order, and are applied without unit conversion.

Create OSC Text nodes yourself. The script only creates managed handle Null
nodes for Bone Local Transform Override inputs. Created handles stay as layer
nodes because handles added as JavaScript node children do not update correctly
in the current Notch test scene.

Required node setup:

    OSC Text node name: movin_skeleton_json
    OSC Address:        /MOVIN/Notch/Skeleton

    OSC Text node name: movin_frame_json
    OSC Address:        /MOVIN/Notch/Frame

Add this file as a JavaScript resource and assign it to a Javascript Node. No global
inputs or outputs are required -- the defaults below are the working configuration.
Create a global input only to override one of them; progress and problems are reported
to the Notch log window (View -> Log Window) either way.

Overridable values:

    scene_transform_root_name  string, optional. Empty = auto-select: every hierarchy
                               in the layer is scored by how many incoming bone names
                               it matches exactly, and the best is driven. That lets a
                               project hold several rigs and follow whichever character
                               MOVIN is streaming. Set it only to pin one hierarchy.
    skeleton_text_node_name    string, default: movin_skeleton_json
    frame_text_node_name       string, default: movin_frame_json
    skeleton_json              string, optional connected OSC Text value
    frame_json                 string, optional connected OSC Text value
    input_skeleton_scale       float,  default: 1.0
    position_x_sign            float,  default: 1.0
    position_y_sign            float,  default: 1.0
    position_z_sign            float,  default: 1.0
    euler_x_sign               float,  default: 1.0
    euler_y_sign               float,  default: 1.0
    euler_z_sign               float,  default: 1.0
    apply_position             float,  default: 1.0
    apply_rotation             float,  default: 1.0
    use_namespace_alias        float,  default: 1.0
    local_transform_override_input_name string, default: Local Transform Override
    handle_node_type          string, default: 3D::Null
    handle_node_prefix        string, default: movin_handle_

Optional global outputs, for wiring to an Extractor node. The log covers the same
ground, so these are only worth adding if you want the numbers on screen:

    skeleton_valid
    received_frame_index
    mapped_bone_count
    applied_bone_count
    handle_node_count
    deleted_handle_node_count
*/

// Optional. Leave empty to auto-select: every hierarchy in the layer is scored by
// how many incoming bone names it matches exactly, and the best one is driven. Set it
// to a node name only to pin one hierarchy -- useful when two rigs share bone names
// and the automatic choice is ambiguous.
var scene_transform_root_name = "";
var skeleton_text_node_name = "movin_skeleton_json";
var frame_text_node_name = "movin_frame_json";
var skeleton_json = "";
var frame_json = "";
var input_skeleton_scale = 1.0;

// MOVIN's rig and the FBX Notch imports face opposite directions: every bone's rest
// offset differs from the streamed offset by a negated X and Z, which is a 180 degree
// rotation about Y. Reflecting an axis negates that axis's translation and the rotation
// about the other two, so an X-and-Z flip is these four values. The remaining overall
// 180 degrees is cancelled by Rotation Heading = -180 on each 3D Scene node.
//
// Both MOVIN rigs need this. Set them all back to 1.0 for a rig that already agrees
// with MOVIN's orientation.
var position_x_sign = -1.0;
var position_y_sign = 1.0;
var position_z_sign = -1.0;
var euler_x_sign = -1.0;
var euler_y_sign = 1.0;
var euler_z_sign = -1.0;
var apply_position = 1.0;
var apply_rotation = 1.0;
var use_namespace_alias = 1.0;
var local_transform_override_input_name = "Local Transform Override";
// var handle_node_type = "3D::Other::Null";
var handle_node_type = "3D::Null";
var handle_node_prefix = "movin_handle_";

var skeleton_valid = 0.0;
var received_frame_index = -1.0;
var mapped_bone_count = 0.0;
var applied_bone_count = 0.0;
var handle_node_count = 0.0;
var deleted_handle_node_count = 0.0;

var text_current_value_property_name = "Attributes.Current Value";
var rad_to_deg = 57.29577951308232;
var quaternion_epsilon = 0.000001;

var setup_done = 0.0;
var scene_layer = undefined;
var skeleton_text_node = undefined;
var frame_text_node = undefined;
var candidate_roots = [];
var target_nodes_by_name = {};
var bone_nodes_by_index = [];
var bone_handle_nodes_by_index = [];
var handle_nodes_by_bone_name = {};
var handle_connections_by_key = {};
var handle_bindings = [];
var last_skeleton_json = "";
var last_skeleton_signature = "";
var last_frame_json = "";
var mapped_id = undefined;
var mapped_bone_total = -1;

function Init() {
    clear_handle_state();
    scene_layer = UpdateContext.Layer;
    deleted_handle_node_count = delete_existing_handle_nodes();
    Log("movin_notch_mocap_receiver loaded, deleted handles: " + deleted_handle_node_count);
}

function Update() {
    skeleton_valid = 0.0;
    applied_bone_count = 0.0;

    ensure_setup();
    update_skeleton_mapping();
    apply_frame();
}

function ensure_setup() {
    if (!as_bool(setup_done)) {
        scene_layer = UpdateContext.Layer;
        candidate_roots = [];

        var root_name = "";

        if (typeof scene_transform_root_name !== "undefined") {
            root_name = trim_text(scene_transform_root_name);
        }

        if (root_name.length > 0) {
            candidate_roots.push(require_layer_node(scene_layer, root_name));
            Log("movin_notch_mocap_receiver ready, hierarchy pinned to '" + root_name + "'");
        }
        else {
            // No root pinned: every hierarchy in the layer is a candidate and the one
            // matching the incoming bone names wins. That is what lets a project hold
            // several rigs and follow whichever character MOVIN is streaming, without
            // the ambiguity of two hierarchies whose roots share a name.
            var all_nodes = list_layer_nodes();

            try {
                candidate_roots = pick_roots(all_nodes);
            }
            catch (e) {
                candidate_roots = [];
            }

            // Root detection depends on how GetNode() enumerates the layer, which is
            // not documented. If it yields nothing usable, fall back to treating every
            // layer node as a candidate -- scoring still finds the right hierarchy, and
            // a wrong guess here must not stop the receiver.
            if (candidate_roots.length === 0) {
                candidate_roots = all_nodes;
                Log("movin_notch_mocap_receiver ready, root detection found nothing; "
                    + "scoring all " + candidate_roots.length + " layer nodes");
            }
            else {
                Log("movin_notch_mocap_receiver ready, auto-selecting among "
                    + candidate_roots.length + " of " + all_nodes.length + " layer nodes");
            }
        }

        skeleton_text_node = find_optional_layer_node(skeleton_text_node_name);
        frame_text_node = find_optional_layer_node(frame_text_node_name);
        setup_done = 1.0;
    }
}

function list_layer_nodes() {
    var all_nodes = [];
    var prefix = require_text(handle_node_prefix, "handle_node_prefix");
    var node_count = 0;

    try {
        node_count = scene_layer.GetNumNodes();
    }
    catch (e) {
        node_count = 0;
    }

    for (var node_index = 0; node_index < node_count; node_index++) {
        try {
            var node = scene_layer.GetNode(node_index);

            if (typeof node !== "undefined" && !starts_with(node.GetName(), prefix)) {
                all_nodes.push(node);
            }
        }
        catch (e) {
            // skip anything the layer will not hand over
        }
    }

    return all_nodes;
}

// Keep the nodes that are nobody's child. GetNode() may list children too, so subtract
// everything reachable as a child before deciding what counts as a hierarchy root.
function pick_roots(all_nodes) {
    var child_names = {};

    for (var i = 0; i < all_nodes.length; i++) {
        mark_children(all_nodes[i], child_names);
    }

    var roots = [];

    for (var j = 0; j < all_nodes.length; j++) {
        if (typeof child_names[all_nodes[j].GetName()] === "undefined") {
            roots.push(all_nodes[j]);
        }
    }

    return roots;
}

function mark_children(node, child_names) {
    var children = get_children(node);

    for (var child_index = 0; child_index < children.length; child_index++) {
        child_names[children[child_index].GetName()] = 1.0;
        mark_children(children[child_index], child_names);
    }
}

// GetChild() can hand back undefined for indices below GetNumChildren(), so never
// dereference the result directly. Walking the whole layer hits node types the
// single-hierarchy walk never did, where that happens.
function get_children(node) {
    var children = [];
    var child_count = 0;

    try {
        child_count = node.GetNumChildren();
    }
    catch (e) {
        return children;
    }

    for (var child_index = 0; child_index < child_count; child_index++) {
        try {
            var child = node.GetChild(child_index);

            if (typeof child !== "undefined") {
                child.GetName();
                children.push(child);
            }
        }
        catch (e) {
            // unusable child, skip it
        }
    }

    return children;
}

// Score each candidate hierarchy by how many incoming bone names it matches exactly,
// and keep the best. Exact matches only: an alias match is what lets one rig's names
// bind to a different rig, so it must not influence the choice.
function select_hierarchy(bones) {
    var best_root = undefined;
    var best_score = -1;

    for (var i = 0; i < candidate_roots.length; i++) {
        var names = {};
        collect_names(candidate_roots[i], names);
        var score = 0;

        for (var b = 0; b < bones.length; b++) {
            if (typeof names[bones[b]] !== "undefined") {
                score += 1;
            }
        }

        if (score > best_score) {
            best_score = score;
            best_root = candidate_roots[i];
        }
    }

    if (typeof best_root === "undefined") {
        fail("No hierarchy to drive. Set scene_transform_root_name, or check the layer.");
    }

    if (candidate_roots.length > 1) {
        Log("movin selected hierarchy '" + best_root.GetName() + "' ("
            + best_score + "/" + bones.length + " exact bone matches)");
    }

    return best_root;
}

function collect_names(node, names) {
    names[node.GetName()] = 1.0;
    var children = get_children(node);

    for (var child_index = 0; child_index < children.length; child_index++) {
        collect_names(children[child_index], names);
    }
}

function update_skeleton_mapping() {
    // var find_me = scene_layer.FindNode("find_me");
    // Log(find_me.GetCategoryAndType());


    var text = read_external_text(skeleton_json, skeleton_text_node);

    if (text.length > 0 && text !== last_skeleton_json) {
        var packet = JSON.parse(text);
        var bones = packet.bones;
        var skeleton_signature = bones.join("|");

        if (skeleton_signature !== last_skeleton_signature) {
            map_skeleton_bones(bones);
            last_skeleton_signature = skeleton_signature;
        }

        mapped_id = packet_id(packet);

        skeleton_valid = 1.0;
        last_skeleton_json = text;
    }
    else if (bone_handle_nodes_by_index.length > 0) {
        skeleton_valid = 1.0;
    }
}

function map_skeleton_bones(bones) {
    release_handles();

    bone_nodes_by_index = [];
    bone_handle_nodes_by_index = [];
    mapped_bone_count = 0.0;

    // Re-resolve the target hierarchy for this skeleton, then rebuild the name map
    // from scratch -- carrying entries over would let a previous rig's nodes answer
    // lookups for this one.
    target_nodes_by_name = {};
    collect_target_nodes(select_hierarchy(bones));

    mapped_bone_total = bones.length;

    // Newly created handles sit at (0,0,0), and apply_frame() skips a frame whose JSON it
    // has already applied. If the frame node still holds that JSON when a re-map lands, the
    // handles are never written and every bone collapses onto its parent for one frame --
    // a visible snap, worst at the head. Clearing this guarantees the next apply writes.
    last_frame_json = "";

    var skipped = [];

    for (var bone_index = 0; bone_index < bones.length; bone_index++) {
        var bone_name = bones[bone_index];
        var node = find_target_node(bone_name);

        if (typeof node !== "undefined") {
            // A name can resolve to a node that is not a Bone -- MOVIN streams
            // "RootBone", and some rigs import a plain transform by that name, which
            // has no Local Transform Override input. Without this guard a single such
            // node aborts the whole loop and nothing gets connected.
            try {
                var handle_node = get_or_create_handle_node(bone_name);
                connect_handle_to_bone(node, handle_node);
                bone_nodes_by_index[bone_index] = node;
                bone_handle_nodes_by_index[bone_index] = handle_node;
                mapped_bone_count += 1.0;
            }
            catch (e) {
                skipped.push(bone_name);
            }
        }
    }

    Log("movin skeleton mapped: " + mapped_bone_count + "/" + bones.length);

    if (skipped.length > 0) {
        Log("movin skeleton could not drive: " + skipped.join(", "));
    }
}

function apply_frame() {
    var text = read_external_text(frame_json, frame_text_node);

    if (text.length > 0 && text !== last_frame_json && bone_handle_nodes_by_index.length > 0) {
        var packet = JSON.parse(text);

        // Frame packets arrive every frame, the skeleton only on its own interval, so after
        // the streamed character changes there is a window where new frame values would be
        // pushed through the previous character's index-to-handle mapping. Bone 5 of one rig
        // lands on bone 5 of another and the result is scrambled. Both packets carry the
        // character id, so wait for a skeleton that agrees before applying anything.
        if (!id_matches_mapping(packet)) {
            // The id changing is the earliest signal that the character switched, so let
            // the previous rig go now instead of holding its last pose until the next
            // skeleton packet. Clearing the signature makes sure the next skeleton always
            // re-maps, including when the earlier character comes back.
            release_handles();
            bone_nodes_by_index = [];
            bone_handle_nodes_by_index = [];
            mapped_bone_count = 0.0;
            last_skeleton_signature = "";
            mapped_id = undefined;
            last_frame_json = text;
            return;
        }

        var values = get_frame_values(packet);

        // Toggling hand streaming changes how many bones are on the wire, which renumbers
        // every slot after the first finger. The frame packet switches immediately but the
        // skeleton only arrives on its own interval, so for a few frames new slot numbers
        // would be applied through the old mapping. The id is unchanged here, so it cannot
        // catch this -- the bone count can. Hold the last good pose until the skeleton
        // agrees, and leave last_frame_json alone so the re-map applies at once.
        if (mapped_bone_total >= 0 && values.length !== mapped_bone_total) {
            return;
        }
        var position_scale = as_number(input_skeleton_scale, "input_skeleton_scale");
        var use_position = as_bool(apply_position);
        var use_rotation = as_bool(apply_rotation);
        var axis_signs = get_axis_signs();

        applied_bone_count = apply_frame_values(values, position_scale, use_position, use_rotation, axis_signs);
        received_frame_index = packet.f;
        last_frame_json = text;
    }
}

function packet_id(packet) {
    return typeof packet.id === "undefined" ? "" : "" + packet.id;
}

function id_matches_mapping(packet) {
    if (typeof mapped_id === "undefined") {
        return true;
    }

    return packet_id(packet) === mapped_id;
}

function get_frame_values(packet) {
    var values = packet.values;

    if (typeof values === "undefined") {
        values = packet.bones;
    }

    if (typeof values === "undefined") {
        fail("Frame JSON has no values array");
    }

    return values;
}

function apply_frame_values(values, position_scale, use_position, use_rotation, axis_signs) {
    var count = 0.0;

    for (var value_index = 0; value_index < values.length; value_index++) {
        var sample = values[value_index];
        var bone_index = sample[0];
        var node = bone_handle_nodes_by_index[bone_index];

        if (typeof node !== "undefined") {
            set_handle_transform(node, sample, position_scale, use_position, use_rotation, axis_signs);
            count += 1.0;
        }
    }

    return count;
}

function set_handle_transform(handle_node, sample, position_scale, use_position, use_rotation, axis_signs) {
    if (use_position) {
        handle_node.SetFloat("Transform.Position X", sample[1] * position_scale * axis_signs.position_x);
        handle_node.SetFloat("Transform.Position Y", sample[2] * position_scale * axis_signs.position_y);
        handle_node.SetFloat("Transform.Position Z", sample[3] * position_scale * axis_signs.position_z);
    }

    if (use_rotation) {
        var euler = {
            x: sample[4],
            y: sample[5],
            z: sample[6]
        };
        handle_node.SetFloat("Transform.Rotation Pitch", euler.x * axis_signs.euler_x);
        handle_node.SetFloat("Transform.Rotation Heading", euler.y * axis_signs.euler_y);
        handle_node.SetFloat("Transform.Rotation Bank", euler.z * axis_signs.euler_z);
    }

}

function get_axis_signs() {
    return {
        position_x: as_number(position_x_sign, "position_x_sign"),
        position_y: as_number(position_y_sign, "position_y_sign"),
        position_z: as_number(position_z_sign, "position_z_sign"),
        euler_x: as_number(euler_x_sign, "euler_x_sign"),
        euler_y: as_number(euler_y_sign, "euler_y_sign"),
        euler_z: as_number(euler_z_sign, "euler_z_sign")
    };
}

function get_or_create_handle_node(bone_name) {
    var handle_node = handle_nodes_by_bone_name[bone_name];

    if (typeof handle_node === "undefined") {
        var handle_name = handle_node_name(bone_name);
        handle_node = find_optional_layer_node(handle_name);

        if (typeof handle_node === "undefined") {
            handle_node = create_handle_node(handle_name);
        }

        handle_nodes_by_bone_name[bone_name] = handle_node;
        handle_node_count += 1.0;
    }

    return handle_node;
}

function connect_handle_to_bone(target_node, handle_node) {
    var input_name = require_text(local_transform_override_input_name, "local_transform_override_input_name");
    var connection_key = target_node.GetName() + "|" + handle_node.GetName() + "|" + input_name;

    if (typeof handle_connections_by_key[connection_key] === "undefined") {
        target_node.AddInput(handle_node, input_name);
        handle_connections_by_key[connection_key] = 1.0;
        handle_bindings.push({ bone: target_node, handle: handle_node, input: input_name });
    }
}

// Disconnect and delete every handle currently driving a rig.
//
// Without this, switching the streamed character leaves the previous rig's bones still
// overridden by handles frozen on their last frame -- and since those values carry the
// actor's bone offsets, the abandoned character keeps a mangled pose rather than
// returning to its bind pose. Dropping the override hands each bone back its own
// local transform.
function release_handles() {
    var released = 0;

    for (var i = 0; i < handle_bindings.length; i++) {
        try {
            handle_bindings[i].bone.RemoveInput(handle_bindings[i].handle,
                                               handle_bindings[i].input);
        }
        catch (e) {
            // the bone may already be gone; deleting the handle below still detaches it
        }
    }

    for (var name in handle_nodes_by_bone_name) {
        try {
            if (handle_nodes_by_bone_name[name].DeleteNode()) {
                released += 1;
            }
        }
        catch (e) {
            // nothing to clean up
        }
    }

    handle_bindings = [];
    handle_nodes_by_bone_name = {};
    handle_connections_by_key = {};
    handle_node_count = 0.0;

    if (released > 0) {
        Log("movin released " + released + " handles from the previous rig");
    }
}

// CreateNode's type string is version-dependent: "3D::Null" worked on Notch
// 1.0.0.223 but returns something unusable on 1.0.2.017, and because the return is
// not undefined the old code accepted it -- every subsequent SetName / AddInput /
// SetFloat then silently did nothing while the counters still looked healthy.
//
// So verify the node instead of trusting the return: set its name and read it back.
// Anything that fails that check is not a node we can drive. Candidates are tried in
// order, starting with whatever handle_node_type is set to, and the one that works is
// logged so it can be made the default.
function create_handle_node(handle_name) {
    var candidates = [require_text(handle_node_type, "handle_node_type"),
                      "3D::Other::Null", "3D::Nulls::Null", "Null"];
    var tried = [];

    for (var i = 0; i < candidates.length; i++) {
        var type_name = candidates[i];

        if (tried.indexOf(type_name) >= 0) {
            continue;
        }

        tried.push(type_name);
        var node = undefined;

        try {
            node = scene_layer.CreateNode(type_name);
        }
        catch (e) {
            node = undefined;
        }

        if (typeof node === "undefined") {
            continue;
        }

        var usable = false;

        try {
            node.SetName(handle_name);
            usable = node.GetName() === handle_name;
        }
        catch (e) {
            usable = false;
        }

        if (usable) {
            if (type_name !== handle_node_type) {
                Log("movin handle node type '" + handle_node_type + "' did not work; using '"
                    + type_name + "' instead -- set handle_node_type to that value");
            }

            return node;
        }

        try {
            node.DeleteNode();
        }
        catch (e) {
            // nothing to clean up
        }
    }

    fail("Could not create a usable handle node. Tried: " + tried.join(", ")
        + ". Create a Null in the project, note its type, and set handle_node_type to it.");
}

function handle_node_name(bone_name) {
    return require_text(handle_node_prefix, "handle_node_prefix") + sanitize_node_name(bone_name);
}

function sanitize_node_name(name) {
    var result = "";

    for (var i = 0; i < name.length; i++) {
        var c = name.charAt(i);

        if (is_node_name_char(c)) {
            result += c;
        }
        else {
            result += "_";
        }
    }

    return result;
}

function is_node_name_char(c) {
    return (
        (c >= "a" && c <= "z") ||
        (c >= "A" && c <= "Z") ||
        (c >= "0" && c <= "9") ||
        c === "_"
    );
}

function clear_handle_state() {
    setup_done = 0.0;
    candidate_roots = [];
    target_nodes_by_name = {};
    bone_nodes_by_index = [];
    bone_handle_nodes_by_index = [];
    handle_nodes_by_bone_name = {};
    handle_connections_by_key = {};
    handle_bindings = [];
    mapped_id = undefined;
    mapped_bone_total = -1;
    last_skeleton_json = "";
    last_skeleton_signature = "";
    last_frame_json = "";
    mapped_bone_count = 0.0;
    applied_bone_count = 0.0;
    handle_node_count = 0.0;
}

function delete_existing_handle_nodes() {
    var deleted_count = 0.0;
    var prefix = require_text(handle_node_prefix, "handle_node_prefix");
    var node_count = scene_layer.GetNumNodes();

    for (var node_index = node_count - 1; node_index >= 0; node_index--) {
        var node = scene_layer.GetNode(node_index);

        if (starts_with(node.GetName(), prefix)) {
            if (node.DeleteNode()) {
                deleted_count += 1.0;
            }
        }
    }

    return deleted_count;
}

function trim_text(text) {
    return ("" + text).replace(/^\s+|\s+$/g, "");
}

function starts_with(text, prefix) {
    return text.substring(0, prefix.length) === prefix;
}

function collect_target_nodes(node) {
    add_target_node_key(node.GetName(), node);

    var children = get_children(node);

    for (var child_index = 0; child_index < children.length; child_index++) {
        collect_target_nodes(children[child_index]);
    }
}

function add_target_node_key(name, node) {
    add_target_node_key_exact(name, node);
    add_target_node_key_exact(name.toLowerCase(), node);

    if (as_bool(use_namespace_alias)) {
        var stripped_name = strip_namespace(name);
        add_target_node_key_exact(stripped_name, node);
        add_target_node_key_exact(stripped_name.toLowerCase(), node);
    }
}

function add_target_node_key_exact(name, node) {
    if (typeof target_nodes_by_name[name] === "undefined") {
        target_nodes_by_name[name] = node;
    }
}

function find_target_node(name) {
    var node = target_nodes_by_name[name];

    if (typeof node === "undefined") {
        node = target_nodes_by_name[name.toLowerCase()];
    }

    if (typeof node === "undefined" && as_bool(use_namespace_alias)) {
        var stripped_name = strip_namespace(name);
        node = target_nodes_by_name[stripped_name];

        if (typeof node === "undefined") {
            node = target_nodes_by_name[stripped_name.toLowerCase()];
        }
    }

    return node;
}

function read_external_text(global_text, node) {
    var text = "";

    if (typeof global_text !== "undefined") {
        text = "" + global_text;
    }

    if (text.length === 0 && typeof node !== "undefined") {
        text = node.GetString(text_current_value_property_name);
    }

    return text;
}

function strip_namespace(name) {
    var colon_index = name.lastIndexOf(":");
    var stripped = name;

    if (colon_index >= 0) {
        stripped = name.substring(colon_index + 1);
    }

    return stripped;
}

function normalize_quaternion(x, y, z, w) {
    var length = Math.sqrt(x * x + y * y + z * z + w * w);
    var q = {
        x: 0.0,
        y: 0.0,
        z: 0.0,
        w: 1.0
    };

    if (length > quaternion_epsilon) {
        q.x = x / length;
        q.y = y / length;
        q.z = z / length;
        q.w = w / length;
    }

    return q;
}

function quaternion_to_euler_xyz(x, y, z, w) {
    var sinr_cosp = 2.0 * (w * x + y * z);
    var cosr_cosp = 1.0 - 2.0 * (x * x + y * y);
    var pitch = Math.atan2(sinr_cosp, cosr_cosp);

    var sinp = 2.0 * (w * y - z * x);
    var heading = 0.0;

    if (Math.abs(sinp) >= 1.0) {
        heading = signed_half_pi(sinp);
    }
    else {
        heading = Math.asin(sinp);
    }

    var siny_cosp = 2.0 * (w * z + x * y);
    var cosy_cosp = 1.0 - 2.0 * (y * y + z * z);
    var bank = Math.atan2(siny_cosp, cosy_cosp);

    return {
        // x: (pitch * rad_to_deg) % 360,
        // y: (heading * rad_to_deg) % 360,
        // z: (bank * rad_to_deg) % 360
        x: pitch,
        y: heading,
        z: bank
    };
}

function signed_half_pi(value) {
    var result = Math.PI / 2.0;

    if (value < 0.0) {
        result = -result;
    }

    return result;
}

function find_optional_layer_node(node_name) {
    var node = undefined;
    var text = "";

    if (typeof node_name !== "undefined") {
        text = "" + node_name;
    }

    if (text.length > 0) {
        node = scene_layer.FindNode(text);
    }

    return node;
}

function require_layer_node(layer, node_name) {
    var node = layer.FindNode(node_name);

    if (typeof node === "undefined") {
        fail("Missing node: " + node_name);
    }

    return node;
}

function require_text(value, name) {
    var is_missing = typeof value === "undefined";
    var text = "";

    if (!is_missing) {
        text = "" + value;
    }

    if (is_missing || text.length === 0) {
        fail("Missing global input: " + name);
    }

    return text;
}

function as_number(value, name) {
    var number_value = parseFloat(value);

    if (number_value !== number_value) {
        fail("Global input is not numeric: " + name);
    }

    return number_value;
}

function as_bool(value) {
    return parseFloat(value) > 0.5;
}

function fail(message) {
    Log(message);
    throw new Error(message);
}
