"""
오라클 무료 A1(한도만큼, 최대 4코어·24GB) 자리 잡기 (12/23). 깃허브 Actions 가 10분마다 실행 — 자리 나면 한 대 만들고 끝.
네트워크·SSH 키·가용 영역은 지금 쓰는 AMD 서버 것을 그대로 씀. 무료 한도(디스크 합계 200GB) 안에서만 만듦.
공개 저장소라 로그에는 결과만 (OCID·IP·키는 안 찍음).
"""
import os, re, sys
import oci

cfg_text, key_text = os.environ.get("OCI_CONFIG", ""), os.environ.get("OCI_KEY", "")
if not cfg_text.strip() or not key_text.strip():
    print("OCI 비밀값 없음 — 건너뜀"); sys.exit(0)

os.makedirs("/tmp/oci", mode=0o700, exist_ok=True)
pem = key_text.split("-----END PRIVATE KEY-----")[0] + "-----END PRIVATE KEY-----\n"  # 뒤에 붙는 'OCI_API_KEY' 표시 줄 뺌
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
if any(i.shape == "VM.Standard.A1.Flex" for i in alive):
    print("A1 이미 있음 — 할 일 없음"); print("done=true", file=open(os.environ.get("GITHUB_OUTPUT", "/dev/null"), "a")); sys.exit(0)
ref = next((i for i in alive if i.shape == "VM.Standard.E2.1.Micro"), None)
if not ref:
    print("기준 AMD 서버를 못 찾음"); sys.exit(1)

# 무료 디스크 200GB 중 남은 만큼 (gaz 용 AMD 한 대 몫 50GB 는 남겨 둠)
used = sum(v.size_in_gbs for c in comps for v in all_of(block.list_boot_volumes, compartment_id=c, availability_domain=ref.availability_domain).data if v.lifecycle_state != "TERMINATED")
used += sum(v.size_in_gbs for c in comps for v in all_of(block.list_volumes, compartment_id=c).data if v.lifecycle_state != "TERMINATED")
boot = 100 if 200 - used >= 150 else 50
if 200 - used < boot:
    print(f"무료 디스크 부족 (사용 {used}GB) — 안 만듦"); sys.exit(1)

att = all_of(compute.list_vnic_attachments, ref.compartment_id, instance_id=ref.id).data[0]
subnet = vnet.get_vnic(att.vnic_id).data.subnet_id
img = compute.list_images(ref.compartment_id, operating_system="Canonical Ubuntu", operating_system_version="24.04",
                          shape="VM.Standard.A1.Flex", sort_by="TIMECREATED", sort_order="DESC").data[0]
# 계정마다 A1 한도가 다름 (이 계정은 2코어/12GB) → 남은 한도만큼, 최대 4코어/24GB
lim = oci.limits.LimitsClient(config)
avail = lambda n: int(lim.get_resource_availability("compute", n, tenancy).data.available or 0)
ocpus, mem = min(4, avail("standard-a1-core-regional-count")), min(24, avail("standard-a1-memory-regional-count"))
if ocpus < 1 or mem < 6:
    print(f"A1 한도 없음 ({ocpus}코어/{mem}GB)"); sys.exit(1)
M = oci.core.models
try:
    compute.launch_instance(M.LaunchInstanceDetails(
        availability_domain=ref.availability_domain, compartment_id=ref.compartment_id, display_name="shareinfo-a1",
        shape="VM.Standard.A1.Flex", shape_config=M.LaunchInstanceShapeConfigDetails(ocpus=ocpus, memory_in_gbs=mem),
        source_details=M.InstanceSourceViaImageDetails(image_id=img.id, boot_volume_size_in_gbs=boot),
        create_vnic_details=M.CreateVnicDetails(subnet_id=subnet, assign_public_ip=True),
        metadata={"ssh_authorized_keys": ref.metadata.get("ssh_authorized_keys", "")}))
except oci.exceptions.ServiceError as e:
    if "capacity" in (e.message or "").lower() or e.status in (429, 500, 503):
        print(f"자리 없음 ({e.status}) — 10분 뒤 다시"); sys.exit(0)
    print(f"실패: {e.status} {e.code} — {re.sub(r'ocid1[.][\w.-]+', 'ocid…', e.message or '')}")
    # 어떤 한도에 걸렸는지 (숫자만)
    for v in all_of(lim.list_limit_values, tenancy, service_name="compute").data:
        if "a1" in v.name:
            a = lim.get_resource_availability("compute", v.name, tenancy, availability_domain=v.availability_domain).data if v.scope_type == "AD" else lim.get_resource_availability("compute", v.name, tenancy).data
            print(f"  한도 {v.name} ({v.scope_type}): {v.value} · 사용 {a.used} · 남음 {a.available}")
    sys.exit(1)
print(f"A1 생성됨 ({ocpus}코어/{mem}GB, 디스크 {boot}GB)")
print(f"done=true\ncreated={ocpus}코어/{mem}GB", file=open(os.environ.get("GITHUB_OUTPUT", "/dev/null"), "a"))
