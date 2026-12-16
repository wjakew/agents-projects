import Foundation
import Testing

@testable import APCore

@Suite("Router: ścieżki webu")
struct RouteTests {
  @Test(arguments: [
    ("/", Route.myDay),
    ("/tasks", .tasks),
    ("/tasks?task=WEB-12", .task("WEB-12")),
    ("/tasks/WEB-12", .task("WEB-12")),
    ("/projects", .projects),
    ("/projects/WEB", .project("WEB")),
    ("/projects/WEB?task=WEB-3", .task("WEB-3")),
    ("/notes", .notes),
    ("/notes?note=N-4", .note("N-4")),
    ("/diagrams", .diagrams),
    ("/diagrams/D-2", .diagram("D-2")),
    ("/artifacts", .artifacts),
    ("/artifacts/A-9", .artifact("A-9")),
    ("/proposals", .proposals),
    ("/proposals?status=pending", .proposals),
    ("/activity", .activity),
    ("/trash", .trash),
    ("/more", .more),
    ("/admin/users", .admin(.users)),
    ("/admin/app/devices", .admin(.app)),
    ("https://projekty.firma.pl/projects/WEB?task=WEB-7", .task("WEB-7")),
    ("/tasks?task=T%2D3", .task("T-3")),
  ])
  func ścieżkaDajeTrasę(path: String, route: Route) {
    #expect(Route(path: path) == route)
  }

  @Test func nieznaneŚcieżki() {
    #expect(Route(path: "/login") == nil)
    #expect(Route(path: "/admin/nieznane") == nil)
    #expect(Route(path: "/admin") == nil)
  }

  @Test func objectHrefJakWWebie() {
    #expect(Route(objectType: "task", key: "WEB-1") == .task("WEB-1"))
    #expect(Route(objectType: "note", key: "N-1") == .note("N-1"))
    #expect(Route(objectType: "proposal", key: nil) == .proposals)
    #expect(Route(objectType: "task", key: nil) == nil)
  }

  @Test(arguments: [
    Route.myDay, .tasks, .task("WEB-12"), .projects, .project("WEB"), .notes, .note("N-4"), .diagram("D-2"),
    .artifact("A-1"), .proposals, .activity, .trash, .admin(.mail),
  ])
  func ścieżkaWebuWracaDoTrasy(route: Route) {
    #expect(Route(path: route.webPath) == route)
  }
}
