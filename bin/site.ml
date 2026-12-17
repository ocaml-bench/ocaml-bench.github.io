open Yocaml

let site_url = "https://ocaml-bench.github.io"
let site_title = "OCaml Bench"
let site_description = "Notes from benchmarking the OCaml compiler and runtime."

module Source = struct
  let content = Path.rel [ "content" ]
  let posts = Path.(content / "posts")
  let pages = Path.(content / "pages")
  let index = Path.(content / "index.md")
  let css = Path.rel [ "assets"; "css" ]
  let images = Path.rel [ "assets"; "images" ]
  let dashboards = Path.rel [ "dashboards" ]
  let template file = Path.rel [ "templates"; file ]
  let binary = Path.rel [ Sys.argv.(0) ]
end

module Target = struct
  let site = Path.rel [ "_site" ]
  let cache = Path.rel [ ".yocaml-cache" ]
  let posts = Path.(site / "posts")
  let atom = Path.(site / "atom.xml")
  let rss = Path.(site / "rss.xml")

  let as_html into file =
    file |> Path.move ~into |> Path.change_extension "html"
end

let is_markdown = Path.has_extension "md"
let post_link = Target.as_html (Path.abs [ "posts" ])
let markdown_to_html () = Yocaml_cmarkit.content_to_html ~strict:false ()

let process_assets cache =
  let open Eff in
  Action.copy_directory ~into:Target.site Source.css cache
  >>= Action.copy_directory ~into:Target.site Source.images
  >>= Action.copy_directory ~into:Target.site Source.dashboards

let process_page file =
  let open Task in
  Action.Static.write_file_with_metadata
    (Target.as_html Target.site file)
    (Pipeline.track_file Source.binary
    >>> Yocaml_yaml.Pipeline.read_file_with_metadata (module Archetype.Page) file
    >>> markdown_to_html ()
    >>> Yocaml_jingoo.Pipeline.as_template (module Archetype.Page)
          (Source.template "page.html")
    >>> Yocaml_jingoo.Pipeline.as_template (module Archetype.Page)
          (Source.template "layout.html"))

let process_post file =
  let open Task in
  Action.Static.write_file_with_metadata
    (Target.as_html Target.posts file)
    (Pipeline.track_file Source.binary
    >>> Yocaml_yaml.Pipeline.read_file_with_metadata
          (module Archetype.Article)
          file
    >>> markdown_to_html ()
    >>> Yocaml_jingoo.Pipeline.as_template (module Archetype.Article)
          (Source.template "article.html")
    >>> Yocaml_jingoo.Pipeline.as_template (module Archetype.Article)
          (Source.template "layout.html"))

let process_index =
  let open Task in
  let compute_index =
    Archetype.Articles.compute_index
      (module Yocaml_yaml)
      ~where:is_markdown ~compute_link:post_link Source.posts
  in
  Action.Static.write_file_with_metadata
    (Target.as_html Target.site Source.index)
    (Pipeline.track_files [ Source.binary; Source.posts ]
    >>> Yocaml_yaml.Pipeline.read_file_with_metadata (module Archetype.Page)
          Source.index
    >>> markdown_to_html () >>> first compute_index
    >>> Yocaml_jingoo.Pipeline.as_template (module Archetype.Articles)
          (Source.template "index.html")
    >>> Yocaml_jingoo.Pipeline.as_template (module Archetype.Articles)
          (Source.template "layout.html"))

let fetch_posts =
  let open Task in
  Pipeline.track_files [ Source.binary; Source.posts ]
  >>> Archetype.Articles.fetch
        (module Yocaml_yaml)
        ~where:is_markdown ~compute_link:post_link Source.posts

let atom =
  let open Task in
  let authors =
    Nel.singleton (Yocaml_syndication.Person.make "The OCaml Bench team")
  in
  Action.Static.write_file Target.atom
    (fetch_posts
    >>> Yocaml_syndication.Atom.(
          from_articles ~site_url ~authors ~title:(text site_title)
            ~subtitle:(text site_description) ~feed_url:(site_url ^ "/atom.xml")
            ()))

let rss =
  let open Task in
  Action.Static.write_file Target.rss
    (fetch_posts
    >>> Yocaml_syndication.Rss2.from_articles ~title:site_title ~site_url
          ~description:site_description ~feed_url:(site_url ^ "/rss.xml") ())

let process_all () =
  let open Eff in
  Action.restore_cache Target.cache
  >>= process_assets
  >>= Action.batch ~only:`Files ~where:is_markdown Source.pages process_page
  >>= Action.batch ~only:`Files ~where:is_markdown Source.posts process_post
  >>= process_index >>= atom >>= rss
  >>= Action.store_cache Target.cache

let () =
  match Array.to_list Sys.argv with
  | _ :: "serve" :: rest ->
      let port =
        Option.bind (List.nth_opt rest 0) int_of_string_opt
        |> Option.value ~default:8000
      in
      Yocaml_unix.serve ~level:`Info ~target:Target.site ~port process_all
  | _ -> Yocaml_unix.run ~level:`Info process_all
