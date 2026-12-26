"""
DB 전용 두 번째 무료 AMD 서버(E2.1.Micro) 만들기 (12/26) — 지금 서버의 CPU 몫(1/8)을 사이트와 DB 가 나눠 써서 자주 모자람.
네트워크·가용 영역·SSH 키는 지금 서버 것을 그대로 쓰고, 지금 서버(root)의 공개키(OLD_PUBKEY)를 더 넣어 그 서버가 설치·복사를 맡음.
이미 있으면 상태만 보여 줌. 공개 저장소라 OCID·공인 IP 는 안 찍음 (내부 IP 는 10.x 라 찍음).
"""
import os, re, sys
import oci

cfg_text, key_text, pub = os.environ.get("OCI_CONFIG", ""), os.environ.get("OCI_KEY", ""), os.environ.get("OLD_PUBKEY", "").strip()
if not cfg_text.strip() or not key_text.strip():
    print("OCI 비밀값 없음"); sys.exit(1)
os.makedirs("/tmp/oci", mode=0o700, exist_ok=True)
pem = key_text.split("-----END PRIVATE KEY-----")[0] + "-----END PRIVATE KEY-----\n"
with open("/tmp/oci/key.pem", "w") as f: f.write(pem)
os.chmod("/tmp/oci/key.pem", 0o600)
config = {}
for line in cfg_text.splitlines():
    if "=" in line and not line.strip().startswith("#"):
        k, v = line.split("=", 1); config[k.strip()] = v.split("#")[0].strip()
config["key_file"] = "/tmp/oci/key.pem"
oci.config.validate_config(config)

compute, ident = oci.core.ComputeClient(config), oci.identity.IdentityClient(config)
vnet, block = oci.core.VirtualNetworkClient(config), oci.core.BlockstorageClient(config)
all_of = oci.pagination.list_call_get_all_results
tenancy = config["tenancy"]
comps = [tenancy] + [c.id for c in all_of(ident.list_compartments, tenancy, compartment_id_in_subtree=True, lifecycle_state="ACTIVE").data]
alive = [i for c in comps for i in all_of(compute.list_instances, c).data if i.lifecycle_state not in ("TERMINATED", "TERMINATING")]
micro = [i for i in alive if i.shape == "VM.Standard.E2.1.Micro"]
print("서버:", ", ".join(f"{i.display_name}({i.shape.split('.')[-1]}, {i.lifecycle_state})" for i in alive))


def vnic(i):
    att = all_of(compute.list_vnic_attachments, i.compartment_id, instance_id=i.id).data[0]
    return vnet.get_vnic(att.vnic_id).data


db = next((i for i in micro if i.display_name == "shareinfo-db"), None)
ref = next((i for i in micro if i.display_name != "shareinfo-db"), None)
if not ref:
    print("기준 AMD 서버를 못 찾음"); sys.exit(1)
rv = vnic(ref)
print(f"지금 서버 내부 IP: {rv.private_ip}")
# 보안 목록에서 22·5432 가 열려 있는지 (출처만)
sub = vnet.get_subnet(rv.subnet_id).data
for sl in sub.security_list_ids:
    for r in vnet.get_security_list(sl).data.ingress_security_rules:
        t = r.tcp_options.destination_port_range if r.tcp_options and r.tcp_options.destination_port_range else None
        if r.protocol == "all" or (t and t.min <= 5432 <= t.max) or (t and t.min <= 22 <= t.max):
            print(f"  보안 목록 허용: {r.protocol} {f'{t.min}-{t.max}' if t else '모든 포트'} ← {r.source}")

if db is None:
    if len(micro) >= 2:
        print("무료 AMD 2대를 이미 다 씀 — 안 만듦"); sys.exit(1)
    if not pub.startswith("ssh-ed25519 "):
        print("지금 서버 공개키를 못 받음 (crawl-stats 갱신 전) — 안 만듦"); sys.exit(1)
    used = sum(v.size_in_gbs for c in comps for v in all_of(block.list_boot_volumes, compartment_id=c, availability_domain=ref.availability_domain).data if v.lifecycle_state != "TERMINATED")
    used += sum(v.size_in_gbs for c in comps for v in all_of(block.list_volumes, compartment_id=c).data if v.lifecycle_state != "TERMINATED")
    if 200 - used < 50:
        print(f"무료 디스크 부족 (사용 {used}GB) — 안 만듦"); sys.exit(1)
    img = compute.list_images(ref.compartment_id, operating_system="Canonical Ubuntu", operating_system_version="24.04",
                              shape="VM.Standard.E2.1.Micro", sort_by="TIMECREATED", sort_order="DESC").data[0]
    keys = ref.metadata.get("ssh_authorized_keys", "").strip() + "\n" + pub + "\n"
    M = oci.core.models
    try:
        db = compute.launch_instance(M.LaunchInstanceDetails(
            availability_domain=ref.availability_domain, compartment_id=ref.compartment_id, display_name="shareinfo-db",
            shape="VM.Standard.E2.1.Micro", source_details=M.InstanceSourceViaImageDetails(image_id=img.id, boot_volume_size_in_gbs=50),
            create_vnic_details=M.CreateVnicDetails(subnet_id=rv.subnet_id, assign_public_ip=True),
            metadata={"ssh_authorized_keys": keys})).data
    except oci.exceptions.ServiceError as e:
        if "capacity" in (e.message or "").lower() or e.status in (429, 500, 503):
            print(f"자리 없음 ({e.status} {e.code}: {(e.message or '')[:60]}) — 5분 뒤 다시"); sys.exit(75)
        print(f"실패: {e.status} {e.code} — {re.sub(r'ocid1[.][\w.-]+', 'ocid…', e.message or '')}"); sys.exit(1)
    print(f"만드는 중 (디스크 50GB, 이미지 {img.display_name}, 사용 중이던 디스크 {used}GB)")
    db = oci.wait_until(compute, compute.get_instance(db.id), "lifecycle_state", "RUNNING", max_wait_seconds=900).data

print(f"DB 서버: {db.lifecycle_state} · 내부 IP {vnic(db).private_ip}")
print("done=true", file=open(os.environ.get("GITHUB_OUTPUT", "/dev/null"), "a"))
