"use client";
import React from "react";
import { ProjectPreview } from "@webprodigies/flute/preview";
import { sceneModules } from "./catalog";
// Host-owned development flag: no process, Vite or Electron globals in this adapter.
export function FluteProjectPreview({ children, enabled, active, ...props }) {
  if (!enabled) return children;
  return <ProjectPreview {...props} projectId="5fbc68e7-23be-4aaf-b280-4cd159ac5ecf" enabled={enabled} active={active} sceneModules={sceneModules}>{children}</ProjectPreview>;
}
