{ pkgs }:
let
  lib = pkgs.lib;
  frontendSrc = lib.fileset.toSource {
    root = ../../frontend;
    fileset = lib.fileset.unions [
      ../../frontend/package.json
      ../../frontend/package-lock.json
      ../../frontend/index.html
      ../../frontend/tsconfig.json
      ../../frontend/tsconfig.node.json
      ../../frontend/vite.config.ts
      ../../frontend/playwright.config.ts
      ../../frontend/rtk-query-codegen.config.ts
      ../../frontend/src
      ../../frontend/e2e
    ];
  };
in
pkgs.buildNpmPackage {
  pname = "kms-frontend";
  version = "0.1.0";
  src = frontendSrc;
  nodejs = pkgs.nodejs_24;
  npmDepsHash = "sha256-CTDXu2AFevZ2SGV3kwNkm2nh0EjGnf4+wtFRxmy35ss=";
  env = {
    VITE_API_URL = "/api";
  };
  installPhase = ''
    runHook preInstall
    mkdir -p $out
    cp -r dist/. $out/
    runHook postInstall
  '';
  meta = {
    description = "KMS React frontend static bundle";
    platforms = lib.platforms.linux;
  };
}
