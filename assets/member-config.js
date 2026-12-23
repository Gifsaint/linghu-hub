// 令狐复利社 member area config (public values only).
// supabaseUrl:  https://<project-ref>.supabase.co
// supabaseAnonKey: the project's publishable / anon key (safe to publish; RLS blocks direct table reads)
// Leave both empty to keep the member area in "preparing" mode (it then points members to the Gumroad library).
window.LINGHU_MEMBERS = {
  supabaseUrl: "https://jvmnkduemptuyrjwzuyp.supabase.co",
  supabaseAnonKey: "sb_publishable_FxMX2G7jKlxNFQfdFESRSA_lHOA6O5L",
  apiUrl: "", // optional override; default = supabaseUrl + "/functions/v1/member-api"
  gumroadLibraryUrl: "https://app.gumroad.com/library",
  licenseLookupUrl: "https://gumroad.com/license-key-lookup"
};
