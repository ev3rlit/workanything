import * as React from "react";
import { createRoot } from "react-dom/client";
// Built into a self-contained script for an opaque, network-free HTML frame.
Object.assign(globalThis, { React, ReactDOM: Object.freeze({ createRoot }) });
