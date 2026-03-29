
public class Integer {
    public static void main(String[] args) {
        float[] marks = {45.5f, 67.0f, 89.5f, 90.0f, 76.5f};
        float sum =0;
        for(float element: marks){
            sum += element;
        }
        System.out.println("The value of average marks is" + sum/marks.length); 
    }
}