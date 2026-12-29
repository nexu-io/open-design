import {
  CommentPresentation,
  type CommentPresentationProps,
} from "./CommentPresentation";

/** Mount separately from the list to keep expansion local to this detail. */
export function CommentDetail(
  props: CommentPresentationProps & { id: string },
) {
  return <CommentPresentation key={props.id} {...props} detail />;
}
