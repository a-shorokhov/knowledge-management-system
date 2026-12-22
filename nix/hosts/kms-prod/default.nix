{ config, pkgs, lib, ... }:

{
  imports = [
    ./hardware-configuration.nix
    ../../modules/kms.nix
  ];

  # Preserved from the original NixOS 25.11 installation.
  boot.loader.grub.enable = true;
  boot.loader.grub.device = "/dev/sda";
  boot.kernelParams = [ "console=tty0" "console=ttyS0,115200" ];
  boot.growPartition = true;

  networking.hostName = "kms-prod";
  networking.useNetworkd = true;
  networking.useDHCP = true;

  # Harden SSH: key-only access for root and the deploy user.
  services.openssh = {
    enable = true;
    settings = {
      PermitRootLogin = "prohibit-password";
      PasswordAuthentication = false;
      KbdInteractiveAuthentication = false;
      PubkeyAuthentication = true;
      MaxAuthTries = 3;
      ClientAliveInterval = 60;
      ClientAliveCountMax = 3;
      X11Forwarding = false;
      AllowUsers = [ "root" "deploy" ];
    };
  };

  users.mutableUsers = true;

  users.users.root.openssh.authorizedKeys.keys = [
    "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIKA+zUeYkgvnVXyKHG8Cc8ffAqaexve6QoHc1AyHpZu+ monadix@carbom"
  ];

  users.users.deploy = {
    isNormalUser = true;
    extraGroups = [ "wheel" ];
    openssh.authorizedKeys.keys = [
      "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIM50deTmSaOAHVtMjyT58jOxX7551eU7fldpPoyGkykT kms-deploy"
      "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIKA+zUeYkgvnVXyKHG8Cc8ffAqaexve6QoHc1AyHpZu+ monadix@carbom"
    ];
  };

  security.sudo.wheelNeedsPassword = false;

  networking.nftables.enable = true;

  networking.firewall = {
    enable = true;
    allowedTCPPorts = [ 22 ];
    extraInputRules = ''
      # Cloudflare proxy (Flexible) → origin HTTP
      ip saddr { 173.245.48.0/20, 103.21.244.0/22, 103.22.200.0/22, 103.31.4.0/22, 141.101.64.0/18, 108.162.192.0/18, 190.93.240.0/20, 188.114.96.0/20, 197.234.240.0/22, 198.41.128.0/17, 162.158.0.0/15, 104.16.0.0/13, 104.24.0.0/14, 172.64.0.0/13, 131.0.72.0/22 } tcp dport { 80, 443 } accept
      ip6 saddr { 2400:cb00::/32, 2606:4700::/32, 2803:f800::/32, 2405:b500::/32, 2405:8100::/32, 2a06:98c0::/29, 2c0f:f248::/32 } tcp dport { 80, 443 } accept
      # Existing Zabbix monitoring servers
      ip saddr { 92.53.116.12, 92.53.116.111, 92.53.116.119 } tcp dport 10050 accept
    '';
  };

  services.qemuGuest.enable = true;
  services.cloud-init.enable = true;

  environment.etc."cloud/cloud.cfg.d/99-datasource.cfg".text = ''
    datasource_list = [ ConfigDrive, NoCloud, None ]
    datasource:
      ConfigDrive: { }
      NoCloud: { }
  '';

  services.zabbixAgent = {
    enable = true;
    server = "92.53.116.12,92.53.116.111,92.53.116.119";
    settings = {
      StartAgents = 3;
      ListenPort = 10050;
      DebugLevel = 3;
      Timeout = 30;
      DenyKey = "system.run[*]";
      UserParameter = "timeweb_config_version,echo 129";
    };
  };

  environment.systemPackages = with pkgs; [
    bash
    curl
    wget
    vim
    htop
    git
    python3
    sops
    age
  ];

  time.timeZone = "UTC";
  i18n.defaultLocale = "en_US.UTF-8";

  nix.settings.experimental-features = [ "nix-command" "flakes" ];
  nix.settings.trusted-users = [ "root" "deploy" ];

  system.activationScripts.fhs-compat = lib.stringAfter [ "etc" ] ''
    mkdir -p /usr/lib
    ln -sf ${pkgs.openssh}/libexec/sftp-server /usr/lib/sftp-server
    ln -sf ${pkgs.bash}/bin/bash /bin/bash
  '';

  nix.gc = {
    automatic = true;
    dates = "weekly";
    options = "--delete-older-than 30d";
  };

  zramSwap.enable = true;

  system.stateVersion = "25.11";

  # BEGIN CVE HARDENING (preserved from original configuration)
  boot.blacklistedKernelModules = [ "algif_aead" ];

  boot.extraModprobeConfig = ''
    # CVE-2026-31431
    install algif_aead ${pkgs.coreutils}/bin/false
    # Dirty-Frag CVE
    install esp4 ${pkgs.coreutils}/bin/false
    install esp6 ${pkgs.coreutils}/bin/false
    install rxrpc ${pkgs.coreutils}/bin/false
  '';

  boot.kernel.sysctl."kernel.yama.ptrace_scope" = 2;
  # CVE-2026-80587
  boot.kernel.sysctl."net.mptcp.enabled" = 0;
  # END CVE HARDENING

  sops.defaultSopsFile = ../../../secrets/prod.yaml;
  sops.age.sshKeyPaths = [ "/etc/ssh/ssh_host_ed25519_key" ];

  sops.secrets = {
    SECRET_KEY = { };
    YANDEX_AI_FOLDER_ID = { };
    YANDEX_AI_API_KEY = { };
    GARAGE_RPC_SECRET = { };
    GARAGE_ADMIN_TOKEN = { };
    S3_ACCESS_KEY = { };
    S3_SECRET_KEY = { };
  };

  services.kms = {
    enable = true;
    domain = "xn--d1aobi0ai8c.xn--80aimiggg3a.xn--p1ai";
  };
}
