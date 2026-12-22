{ self, deploy-rs }:
let
  system = "x86_64-linux";
in
{
  nodes.kms-prod = {
    hostname = "kms-origin";
    sshUser = "deploy";
    sshOpts = [ "-p" "22" ];
    remoteBuild = false;
    magicRollback = true;
    autoRollback = true;
    profiles.system = {
      user = "root";
      path = deploy-rs.lib.${system}.activate.nixos self.nixosConfigurations.kms-prod;
    };
  };
}
