/* tslint:disable */
/* eslint-disable */

export class CanvasEngine {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Run any figcraft engine command by id with JSON params (`""` or `"{}"` for none).
     */
    command(id: string, params_json: string): string;
    command_ids(): string;
    /**
     * The last rendered frame as RGBA8 bytes.
     */
    frame(): Uint8Array;
    /**
     * Byte length of the last rendered frame (width * height * 4).
     */
    frame_len(): number;
    /**
     * Byte offset of the last rendered frame inside wasm linear memory. Read it through the
     * memory export immediately; any later wasm call can move it.
     */
    frame_ptr(): number;
    /**
     * Run a command without the status/layer envelope (camera moves, viewport sync).
     */
    light_command(id: string, params_json: string): string;
    /**
     * Load font bytes (TTF/OTF) into figcraft-text's database. Returns the families added.
     */
    load_font(bytes: Uint8Array): string;
    /**
     * Tell the engine its file is saved (after the bytes reached storage).
     */
    mark_saved(): string;
    constructor();
    /**
     * Open a `.figcraft` (or any supported) file from bytes under a display name.
     */
    open(name: string, bytes: Uint8Array): string;
    /**
     * The active document's pages, without the layer tree.
     */
    pages(): string;
    /**
     * Feed one pointer event. kind: 0 down, 1 move, 2 up, 3 hover, 4 double click.
     * mods bitmask: 1 shift, 2 alt, 4 cmd, 8 ctrl, 16 space. `x`/`y` are page coordinates.
     */
    pointer(kind: number, x: number, y: number, zoom: number, mods: number, sx: number, sy: number): string;
    /**
     * Render the active page into the frame buffer. `bg` is packed RGBA `0xRRGGBBAA`.
     */
    render(width: number, height: number, ox: number, oy: number, scale: number, bg: number): string;
    /**
     * Serialize the active document to `.figcraft` bytes (base64 in `result.data`).
     */
    save(): string;
    /**
     * Current engine status + full layer tree of the active page.
     */
    status(): string;
    /**
     * The active document's camera: `{cx, cy, zoom, vw, vh, ...}`.
     */
    view(): string;
}

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_canvasengine_free: (a: number, b: number) => void;
    readonly canvasengine_command: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly canvasengine_command_ids: (a: number, b: number) => void;
    readonly canvasengine_frame: (a: number, b: number) => void;
    readonly canvasengine_frame_len: (a: number) => number;
    readonly canvasengine_frame_ptr: (a: number) => number;
    readonly canvasengine_light_command: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly canvasengine_load_font: (a: number, b: number, c: number, d: number) => void;
    readonly canvasengine_mark_saved: (a: number, b: number) => void;
    readonly canvasengine_new: () => number;
    readonly canvasengine_open: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly canvasengine_pages: (a: number, b: number) => void;
    readonly canvasengine_pointer: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => void;
    readonly canvasengine_render: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => void;
    readonly canvasengine_save: (a: number, b: number) => void;
    readonly canvasengine_status: (a: number, b: number) => void;
    readonly canvasengine_view: (a: number, b: number) => void;
    readonly __wbindgen_export: (a: number) => void;
    readonly __wbindgen_add_to_stack_pointer: (a: number) => number;
    readonly __wbindgen_export2: (a: number, b: number) => number;
    readonly __wbindgen_export3: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_export4: (a: number, b: number, c: number) => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
